/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  CreditDeductionDto,
  DeductionDetailEntryDto,
  DeductionTypeFilter,
  UnscheduledTimeslotGroupDto,
} from '../api/orders';

export interface DeductionOperatorContext {
  isAdmin: boolean;
  currentAccountId?: string | null;
}

export const DEDUCTION_HOLDER_FILTER_ALL = 'ALL';
export const DEDUCTION_HOLDER_FILTER_MINE = 'MINE';
export const DEDUCTION_REMARK_MIN_LENGTH = 1;
export const DEDUCTION_REMARK_MAX_LENGTH = 200;
export const DEDUCTION_PROOF_MIN_KEYS = 1;
export const DEDUCTION_PROOF_MAX_KEYS = 5;

export interface DeductionHolderOption {
  value: string;
  label: string;
}

export interface DeductionHolderBreakdown {
  holderAccountId: string;
  lessonCount: number;
  points: number;
}

export function deductionGroupKey(group: {
  priceTierPoints: number | null;
  extraPrepFeePoints: number;
  holderAccountId: string;
}): string {
  return `${group.priceTierPoints ?? 0}_${group.extraPrepFeePoints}_${group.holderAccountId}`;
}

export function canOperateDeductionGroup(
  group: Pick<UnscheduledTimeslotGroupDto, 'holderAccountId'>,
  ctx: DeductionOperatorContext
): boolean {
  if (ctx.isAdmin) return true;
  return Boolean(ctx.currentAccountId) && group.holderAccountId === ctx.currentAccountId;
}

/**
 * `[ 全部清零 ]`：将当前操作人有权操作的未排课次分组全部填满 `g.lessonCount`
 */
export function fillPermittedGroupCounts(
  groups: readonly UnscheduledTimeslotGroupDto[],
  currentCounts: Record<string, number>,
  ctx: DeductionOperatorContext
): Record<string, number> {
  const next: Record<string, number> = { ...currentCounts };
  for (const g of groups) {
    const key = deductionGroupKey(g);
    if (canOperateDeductionGroup(g, ctx)) {
      next[key] = g.lessonCount;
    } else if (next[key] === undefined) {
      next[key] = 0;
    }
  }
  return next;
}

/**
 * 轻量重置：将所有分组输入框归零
 */
export function resetAllGroupCounts(
  groups: readonly UnscheduledTimeslotGroupDto[]
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const g of groups) {
    next[deductionGroupKey(g)] = 0;
  }
  return next;
}

interface DeductionSortable {
  id: string;
  createdAt: string;
}

/**
 * Pattern D1：接口按 keyset 升序返回，前端拉取后本地按 `createdAt DESC, id DESC` 重排。
 */
export function sortDeductionsDesc<T extends DeductionSortable>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => {
    const leftMs = Date.parse(left.createdAt);
    const rightMs = Date.parse(right.createdAt);
    if (leftMs !== rightMs) {
      if (Number.isNaN(leftMs)) return 1;
      if (Number.isNaN(rightMs)) return -1;
      return rightMs - leftMs;
    }
    if (left.id === right.id) return 0;
    return left.id < right.id ? 1 : -1;
  });
}

interface DeductionKeywordTarget {
  id: string;
  financeRemark: string;
  detailJson?: readonly Pick<DeductionDetailEntryDto, 'orderId' | 'originalStudentCanonicalName'>[] | null;
}

/**
 * 搜索命中：学员/小班名称、财务备注、清退单号，以及 `detailJson[].orderId` 与 `detailJson[].originalStudentCanonicalName`。
 */
export function matchesDeductionKeyword(
  item: DeductionKeywordTarget,
  subjectName: string,
  keyword: string
): boolean {
  const normalized = keyword.trim().toLowerCase();
  if (!normalized) return true;
  const haystacks: string[] = [subjectName, item.financeRemark, item.id];
  for (const entry of item.detailJson ?? []) {
    if (entry.orderId) haystacks.push(entry.orderId);
    if (entry.originalStudentCanonicalName) haystacks.push(entry.originalStudentCanonicalName);
  }
  return haystacks.some((value) => (value ?? '').toLowerCase().includes(normalized));
}

/**
 * 从 `detailJson` 提取去重后的购课单号列表。
 */
export function collectDistinctOrderIds(
  detailJson?: readonly Pick<DeductionDetailEntryDto, 'orderId'>[] | null
): string[] {
  const seen = new Set<string>();
  for (const entry of detailJson ?? []) {
    if (entry.orderId) seen.add(entry.orderId);
  }
  return Array.from(seen);
}

/**
 * 单内 FIFO 逐节实付积分前缀和：严禁用均价乘节数估算。
 */
export function sumFifoPrefixPoints(slotPointsFifo: readonly number[], count: number): number {
  const safeCount = Math.max(0, Math.min(slotPointsFifo.length, Math.floor(count)));
  let total = 0;
  for (let i = 0; i < safeCount; i += 1) {
    total += slotPointsFifo[i] ?? 0;
  }
  return total;
}

export function matchesDeductionType(
  item: Pick<CreditDeductionDto, 'deductionKind' | 'isAdminFallback'>,
  filter: DeductionTypeFilter
): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'ADMIN_FALLBACK') return item.isAdminFallback;
  return item.deductionKind === filter;
}

interface DeductionHolderTarget {
  operatorAccountId: string;
  detailJson?: readonly Pick<DeductionDetailEntryDto, 'holderAccountId'>[] | null;
}

function collectAccountIds(item: DeductionHolderTarget): string[] {
  const ids = new Set<string>();
  if (item.operatorAccountId) ids.add(item.operatorAccountId);
  for (const entry of item.detailJson ?? []) {
    if (entry.holderAccountId) ids.add(entry.holderAccountId);
  }
  return Array.from(ids);
}

/**
 * 持有人筛选：`ALL` 全量、`MINE` 我经办/直管的记录、其余按具体持有人账号匹配。
 */
export function matchesDeductionHolder(
  item: DeductionHolderTarget,
  filter: string,
  currentAccountId?: string | null
): boolean {
  if (filter === DEDUCTION_HOLDER_FILTER_ALL) return true;
  const target =
    filter === DEDUCTION_HOLDER_FILTER_MINE ? (currentAccountId ?? '') : filter;
  if (!target) return false;
  return collectAccountIds(item).includes(target);
}

export interface CollectDeductionHolderOptionsInput {
  isAdmin: boolean;
  allLabel: string;
  mineLabel: string;
  resolveName: (accountId: string) => string;
}

/**
 * 管理员持有人筛选选项：置顶 `ALL` 与 `⭐ 我经办/直管`，其后为已加载记录中的去重持有人账号。
 * 非管理员返回空数组（不渲染该筛选）。
 */
export function collectDeductionHolderOptions(
  records: readonly DeductionHolderTarget[],
  input: CollectDeductionHolderOptionsInput
): DeductionHolderOption[] {
  if (!input.isAdmin) return [];
  const options: DeductionHolderOption[] = [
    { value: DEDUCTION_HOLDER_FILTER_ALL, label: input.allLabel },
    { value: DEDUCTION_HOLDER_FILTER_MINE, label: input.mineLabel },
  ];
  const holders = new Set<string>();
  for (const record of records) {
    for (const accountId of collectAccountIds(record)) {
      holders.add(accountId);
    }
  }
  const sortedHolders = Array.from(holders).sort((left, right) => left.localeCompare(right));
  for (const accountId of sortedHolders) {
    options.push({ value: accountId, label: input.resolveName(accountId) });
  }
  return options;
}

export function isValidDeductionRemark(value: string): boolean {
  const length = value.trim().length;
  return length >= DEDUCTION_REMARK_MIN_LENGTH && length <= DEDUCTION_REMARK_MAX_LENGTH;
}

export interface DeductionPreConfirmGroup {
  lessonCount: number;
  requiresAdminFallbackProof: boolean;
}

export interface DeductionPreConfirmInput {
  financeRemark: string;
  selectedGroups: readonly DeductionPreConfirmGroup[];
  proofKeyCount: number;
}

export interface DeductionPreConfirmValidation {
  hasSelection: boolean;
  remarkValid: boolean;
  proofRequired: boolean;
  proofValid: boolean;
  valid: boolean;
}

/**
 * 打开双要素弹窗前的硬校验：必须有选中分组、备注 1–200 字；
 * 若任一选中分组需要管理员兜底凭证，则凭证数量必须为 1–5。
 */
export function validateDeductionPreConfirm(
  input: DeductionPreConfirmInput
): DeductionPreConfirmValidation {
  const selected = input.selectedGroups.filter((group) => group.lessonCount > 0);
  const hasSelection = selected.length > 0;
  const remarkValid = isValidDeductionRemark(input.financeRemark);
  const proofRequired = selected.some((group) => group.requiresAdminFallbackProof);
  const proofValid =
    !proofRequired ||
    (input.proofKeyCount >= DEDUCTION_PROOF_MIN_KEYS &&
      input.proofKeyCount <= DEDUCTION_PROOF_MAX_KEYS);
  return {
    hasSelection,
    remarkValid,
    proofRequired,
    proofValid,
    valid: hasSelection && remarkValid && proofValid,
  };
}

/**
 * 双要素盲输节数：空字符串不预填；仅接受正整数。空值/非正数返回 null。
 */
export function parseConfirmTotalLessons(value: string | number): number | null {
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

/**
 * 小班解散卡片按原持有人拆列：每一条 detailJson 代表一个待排课次。
 */
export function summarizeDeductionDetailByHolder(
  detailJson: readonly DeductionDetailEntryDto[]
): DeductionHolderBreakdown[] {
  const map = new Map<string, DeductionHolderBreakdown>();
  for (const entry of detailJson) {
    if (!entry.holderAccountId) continue;
    const existing = map.get(entry.holderAccountId);
    if (existing) {
      existing.lessonCount += 1;
      existing.points += entry.totalPoints;
    } else {
      map.set(entry.holderAccountId, {
        holderAccountId: entry.holderAccountId,
        lessonCount: 1,
        points: entry.totalPoints,
      });
    }
  }
  return Array.from(map.values());
}
