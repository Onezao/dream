/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { UnscheduledTimeslotGroupDto } from '../api/orders';

export interface DeductionOperatorContext {
  isAdmin: boolean;
  currentAccountId?: string | null;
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
