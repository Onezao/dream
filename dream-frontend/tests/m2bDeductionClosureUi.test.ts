/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type {
  CreditDeductionDto,
  DeductionDetailEntryDto,
} from '../src/api/orders';
import i18n, { setLocale } from '../src/i18n';
import {
  DEDUCTION_HOLDER_FILTER_ALL,
  DEDUCTION_HOLDER_FILTER_MINE,
  collectDeductionHolderOptions,
  isValidDeductionRemark,
  matchesDeductionHolder,
  matchesDeductionKeyword,
  matchesDeductionType,
  parseConfirmTotalLessons,
  sortDeductionsDesc,
  summarizeDeductionDetailByHolder,
  validateDeductionPreConfirm,
} from '../src/utils/creditDeduction';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

function detailEntry(overrides: Partial<DeductionDetailEntryDto> = {}): DeductionDetailEntryDto {
  return {
    timeslotId: 'ts_000000001',
    orderId: 'ord_000000001',
    holderAccountId: 'mon_holder01',
    priceTierPoints: 200,
    extraPrepFeePoints: 0,
    totalPoints: 200,
    ...overrides,
  };
}

function deduction(overrides: Partial<CreditDeductionDto> = {}): CreditDeductionDto {
  return {
    id: 'ded_000000001',
    deductionKind: 'ONE_ON_ONE_MANUAL',
    studentProfileId: 'stu_000000001',
    classId: null,
    sourceTag: null,
    totalLessons: 1,
    totalPoints: 200,
    financeRemark: 'refund via WeChat',
    detailJson: [detailEntry()],
    operatorAccountId: 'mon_holder01',
    isAdminFallback: false,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('M2B deduction list pure helpers', () => {
  it('sorts records by createdAt DESC then id DESC (Pattern D1 local sort)', () => {
    const sorted = sortDeductionsDesc([
      deduction({ id: 'ded_a', createdAt: '2026-12-01T10:00:00.000Z' }),
      deduction({ id: 'ded_c', createdAt: '2026-12-03T10:00:00.000Z' }),
      deduction({ id: 'ded_b', createdAt: '2026-12-01T10:00:00.000Z' }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(['ded_c', 'ded_b', 'ded_a']);
  });

  it('matches search keywords against student/class name, remark, record id, and detail order ids', () => {
    const item = deduction({
      id: 'ded_search',
      financeRemark: '线下退款已核对',
      detailJson: [detailEntry({ orderId: 'ord_target_88' })],
    });
    expect(matchesDeductionKeyword(item, 'Alice', 'alice')).toBe(true);
    expect(matchesDeductionKeyword(item, 'Alice', '线下退款')).toBe(true);
    expect(matchesDeductionKeyword(item, 'Alice', 'ded_search')).toBe(true);
    expect(matchesDeductionKeyword(item, 'Alice', 'ord_target_88')).toBe(true);
    expect(matchesDeductionKeyword(item, 'Alice', 'unrelated')).toBe(false);
    expect(matchesDeductionKeyword(item, 'Alice', '   ')).toBe(true);
  });

  it('builds admin holder options with ALL, MINE, and distinct holders; hides for non-admins', () => {
    const records = [
      deduction({
        operatorAccountId: 'mon_a',
        detailJson: [
          detailEntry({ holderAccountId: 'mon_a' }),
          detailEntry({ holderAccountId: 'mon_b' }),
        ],
      }),
      deduction({
        id: 'ded_2',
        operatorAccountId: 'mon_b',
        detailJson: [detailEntry({ holderAccountId: 'mon_b' })],
      }),
    ];

    const options = collectDeductionHolderOptions(records, {
      isAdmin: true,
      allLabel: 'All',
      mineLabel: '⭐ Me',
      resolveName: (accountId) => `Name ${accountId}`,
    });
    expect(options.map((option) => option.value)).toEqual([
      DEDUCTION_HOLDER_FILTER_ALL,
      DEDUCTION_HOLDER_FILTER_MINE,
      'mon_a',
      'mon_b',
    ]);
    expect(options[1].label).toBe('⭐ Me');
    expect(
      collectDeductionHolderOptions(records, {
        isAdmin: false,
        allLabel: 'All',
        mineLabel: '⭐ Me',
        resolveName: (accountId) => accountId,
      })
    ).toEqual([]);
  });

  it('filters by holder including MINE across operator and detail holders', () => {
    const item = deduction({
      operatorAccountId: 'mon_operator',
      detailJson: [detailEntry({ holderAccountId: 'mon_holder' })],
    });
    expect(matchesDeductionHolder(item, DEDUCTION_HOLDER_FILTER_ALL)).toBe(true);
    expect(matchesDeductionHolder(item, DEDUCTION_HOLDER_FILTER_MINE, 'mon_operator')).toBe(true);
    expect(matchesDeductionHolder(item, DEDUCTION_HOLDER_FILTER_MINE, 'mon_holder')).toBe(true);
    expect(matchesDeductionHolder(item, DEDUCTION_HOLDER_FILTER_MINE, 'mon_other')).toBe(false);
    expect(matchesDeductionHolder(item, 'mon_holder', 'mon_operator')).toBe(true);
    expect(matchesDeductionHolder(item, 'mon_other', 'mon_operator')).toBe(false);
  });

  it('filters ADMIN_FALLBACK and exact deduction kinds', () => {
    expect(
      matchesDeductionType(
        { deductionKind: 'ONE_ON_ONE_MANUAL', isAdminFallback: true },
        'ADMIN_FALLBACK'
      )
    ).toBe(true);
    expect(
      matchesDeductionType(
        { deductionKind: 'ONE_ON_ONE_MANUAL', isAdminFallback: false },
        'ADMIN_FALLBACK'
      )
    ).toBe(false);
    expect(
      matchesDeductionType(
        { deductionKind: 'GROUP_CLASS_DISSOLVE', isAdminFallback: false },
        'ONE_ON_ONE_MANUAL'
      )
    ).toBe(false);
    expect(
      matchesDeductionType(
        { deductionKind: 'GROUP_CLASS_DISSOLVE', isAdminFallback: false },
        'GROUP_CLASS_DISSOLVE'
      )
    ).toBe(true);
  });

  it('validates finance remark length 1–200 after trim', () => {
    expect(isValidDeductionRemark('')).toBe(false);
    expect(isValidDeductionRemark('   ')).toBe(false);
    expect(isValidDeductionRemark(' ok ')).toBe(true);
    expect(isValidDeductionRemark('a'.repeat(200))).toBe(true);
    expect(isValidDeductionRemark('a'.repeat(201))).toBe(false);
  });

  it('requires 1–5 proof keys only when a selected group needs admin fallback', () => {
    const base = { financeRemark: 'refund', proofKeyCount: 0 };
    expect(
      validateDeductionPreConfirm({
        ...base,
        selectedGroups: [{ lessonCount: 2, requiresAdminFallbackProof: false }],
      })
    ).toMatchObject({ hasSelection: true, remarkValid: true, proofRequired: false, valid: true });
    expect(
      validateDeductionPreConfirm({
        ...base,
        selectedGroups: [{ lessonCount: 2, requiresAdminFallbackProof: true }],
      })
    ).toMatchObject({ proofRequired: true, proofValid: false, valid: false });
    expect(
      validateDeductionPreConfirm({
        ...base,
        proofKeyCount: 1,
        selectedGroups: [{ lessonCount: 2, requiresAdminFallbackProof: true }],
      })
    ).toMatchObject({ proofRequired: true, proofValid: true, valid: true });
    expect(
      validateDeductionPreConfirm({
        ...base,
        proofKeyCount: 6,
        selectedGroups: [{ lessonCount: 2, requiresAdminFallbackProof: true }],
      })
    ).toMatchObject({ proofValid: false, valid: false });
    expect(
      validateDeductionPreConfirm({
        ...base,
        selectedGroups: [{ lessonCount: 0, requiresAdminFallbackProof: false }],
      })
    ).toMatchObject({ hasSelection: false, valid: false });
  });

  it('parses blind-input lesson counts without prefill and rejects empty/non-positive values', () => {
    expect(parseConfirmTotalLessons('')).toBeNull();
    expect(parseConfirmTotalLessons('   ')).toBeNull();
    expect(parseConfirmTotalLessons('0')).toBeNull();
    expect(parseConfirmTotalLessons('-2')).toBeNull();
    expect(parseConfirmTotalLessons('abc')).toBeNull();
    expect(parseConfirmTotalLessons('3')).toBe(3);
  });

  it('summarizes detailJson entries by original holder', () => {
    const rows = summarizeDeductionDetailByHolder([
      detailEntry({ holderAccountId: 'mon_a', totalPoints: 200 }),
      detailEntry({ holderAccountId: 'mon_a', totalPoints: 200 }),
      detailEntry({ holderAccountId: 'mon_b', totalPoints: 250 }),
    ]);
    expect(rows).toEqual([
      { holderAccountId: 'mon_a', lessonCount: 2, points: 400 },
      { holderAccountId: 'mon_b', lessonCount: 1, points: 250 },
    ]);
  });
});

describe('M2B CreditDeductionsView source contract', () => {
  const viewSource = readSource('src/views/orders/CreditDeductionsView.vue');
  const apiSource = readSource('src/api/orders.ts');

  it('uses Pattern D1 local descending sort after fetch', () => {
    expect(apiSource).toContain('detailJson: DeductionDetailEntryDto[]');
    expect(viewSource).toContain('records.value = sortDeductionsDesc(page.items)');
  });

  it('renders ADMIN_FALLBACK type filter and admin-only holder filter with MINE pin', () => {
    expect(viewSource).toContain("value: 'ADMIN_FALLBACK'");
    expect(viewSource).toContain('matchesDeductionType(item, typeFilter.value)');
    expect(viewSource).toContain('v-if="isAdmin"');
    expect(viewSource).toContain(':label="t(\'deductions.holderFilterLabel\')"');
    expect(viewSource).toContain('collectDeductionHolderOptions');
    expect(viewSource).toContain('matchesDeductionHolder(item, holderFilter.value, currentAccountId.value)');
  });

  it('keeps CreditDeductionsView as a read-only ledger without create-sheet locking', () => {
    expect(viewSource).toContain('data-testid="deductions-readonly-banner"');
    expect(viewSource).not.toContain('openCreateSheet');
    expect(viewSource).not.toContain('previewDeduction(');
    expect(viewSource).not.toContain('createDeduction(');
  });

  it('shows non-blocking future scheduled warnings and empty-state guidance in OrderDeductionSheet', () => {
    const sheetSource = readSource('src/components/orders/OrderDeductionSheet.vue');
    expect(sheetSource).toContain('thisOrderFutureScheduledCount');
    expect(sheetSource).toContain('otherOrdersFutureScheduledCount');
    expect(sheetSource).toContain("path: '/calendar'");
    expect(sheetSource).toContain('blockNoRefundableLessons');
  });

  it('validates remark 1–200 and admin-fallback proof 1–5 before opening the blind modal in OrderDeductionSheet', () => {
    const sheetSource = readSource('src/components/orders/OrderDeductionSheet.vue');
    expect(sheetSource).toContain('isValidDeductionRemark');
    expect(sheetSource).toContain('financeRemark.value.trim().length > 200');
    expect(sheetSource).toContain('requiresFallbackProof');
    expect(sheetSource).toContain('uploadedProofKeys.value.length');
    expect(sheetSource).toContain('deductions.proofRequiredError');
    expect(sheetSource).toContain('if (Object.keys(errors).length > 0)');
  });

  it('never prefills confirmTotalLessons and blocks empty/non-positive blind input in OrderDeductionSheet', () => {
    const sheetSource = readSource('src/components/orders/OrderDeductionSheet.vue');
    expect(sheetSource).toContain("const confirmTotalLessons = ref('')");
    expect(sheetSource).toContain("confirmTotalLessons.value = ''");
    expect(sheetSource).toContain('parseConfirmTotalLessons(confirmTotalLessons.value)');
    expect(sheetSource).toContain("confirmTotalLessons: t('deductions.confirmTotalLessonsInvalid')");
  });

  it('shows group summary, totals, remark, and irreversible warning in the OrderDeductionSheet blind modal', () => {
    const sheetSource = readSource('src/components/orders/OrderDeductionSheet.vue');
    expect(sheetSource).toContain('deductions.confirmOrderIdLine');
    expect(sheetSource).toContain('deductions.confirmOriginalStudentLine');
    expect(sheetSource).toContain('deductions.blindConfirmTotalsLine');
    expect(sheetSource).toContain('deductions.blindConfirmRemarkLine');
    expect(sheetSource).toContain('deductions.irreversibleWarning');
    expect(sheetSource).toContain('border-rose-200');
    expect(sheetSource).toContain('bg-rose-50');
    expect(sheetSource).toContain('text-rose-700');
    expect(sheetSource).toContain('totalDeductLessons');
    expect(sheetSource).toContain('totalRefundPoints');
  });

  it('renders group dissolve card with source tag badge and per-holder breakdown', () => {
    expect(viewSource).toContain("item.deductionKind === 'GROUP_CLASS_DISSOLVE'");
    expect(viewSource).toContain('🏫');
    expect(viewSource).toContain('sourceTagLabel');
    expect(viewSource).toContain('DISSOLVE_REFUND');
    expect(viewSource).toContain('DISSOLVE_CARRYOVER');
    expect(viewSource).toContain('deductions.groupDissolvePendingPointsLabel');
    expect(viewSource).toContain('summarizeDeductionDetailByHolder(item.detailJson)');
  });

  it('bounds line inputs consistently across totals, modal, and payload in OrderDeductionSheet', () => {
    const sheetSource = readSource('src/components/orders/OrderDeductionSheet.vue');
    expect(sheetSource).toContain('(sum, line) => sum + clampLineCount(line)');
    expect(sheetSource).toContain('lessonCount: clampLineCount(line)');
    expect(sheetSource).toContain('selectedLines.value.length > 0');
    expect(sheetSource).toContain('fieldErrors.lines');
  });

  it('fetches detail slices and proof previews through DeductionDetailView and navigates from CreditDeductionsView', () => {
    const detailSource = readSource('src/views/orders/DeductionDetailView.vue');
    expect(apiSource).toContain('export async function getDeductionDetail');
    expect(apiSource).toContain('/orders/deductions/${id}');
    expect(viewSource).toContain('router.push(`/deductions/${item.id}`)');
    expect(viewSource).not.toContain('showDetailSheet');
    expect(detailSource).toContain('getDeductionDetail(id)');
    expect(detailSource).toContain("resourceType: 'credit_deduction'");
    expect(detailSource).toContain('resourceId: id');
    expect(detailSource).toContain('isPdfObjectKey');
    expect(detailSource).toContain('previewProofUrl');
    expect(detailSource).not.toContain('{{ proof.objectKey }}');
    expect(detailSource).not.toContain('{{ p.objectKey }}');
    expect(detailSource).not.toContain('<style');
    expect(detailSource).not.toContain('fixed inset-0');
    expect(viewSource).not.toContain('<style');
    expect(viewSource).not.toContain('fixed inset-0');
  });

  it('redirects creation away from CreditDeductionsView to order detail', () => {
    expect(viewSource).toContain('data-testid="deductions-readonly-banner"');
    expect(viewSource).toContain('goOrdersList');
    expect(viewSource).not.toContain('openCreateSheetFromRoute');
  });

  it('blocks submission while offline with an inline hint in OrderDeductionSheet', () => {
    const sheetSource = readSource('src/components/orders/OrderDeductionSheet.vue');
    expect(sheetSource).toContain('deductions.offlineUnavailableHint');
    expect(sheetSource).toContain(':disabled="isOffline"');
    expect(sheetSource).toContain('if (isOffline.value)');
  });

  it('ships matching zh/en copy for every new deduction key', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('deductions.filterAdminFallback')).toBe('管理员兜底');
    expect(i18n.global.t('deductions.holderFilterMine')).toBe('⭐ 我经办/直管');
    expect(i18n.global.t('deductions.refundPointsHint')).toBe('实际退还积分以先购先扣实付为准');
    expect(i18n.global.t('deductions.emptyUnscheduledAssets')).toBe(
      '该学员当前无可清退的待排课次'
    );
    expect(i18n.global.t('deductions.holderLockNotice', { holder: '张三' })).toBe(
      '[资金由 张三 持有 · 须由原持有人或平台管理员操作清退]'
    );
    expect(i18n.global.t('deductions.groupDissolvePendingPointsLabel')).toBe('核销待上交积分');
    expect(i18n.global.t('deductions.offlineUnavailableHint')).toContain('离线');

    setLocale('en-US');
    expect(i18n.global.t('deductions.filterAdminFallback')).toBe('Admin Fallback');
    expect(i18n.global.t('deductions.holderFilterMine')).toContain('⭐');
    expect(i18n.global.t('deductions.refundPointsHint')).toContain('first-purchased');
    expect(i18n.global.t('deductions.emptyUnscheduledAssets')).toContain('no pending lessons');
    expect(i18n.global.t('deductions.holderLockNotice', { holder: 'Jane' })).toContain(
      'Funds held by Jane'
    );
    expect(i18n.global.t('deductions.offlineUnavailableHint')).toContain('Offline');
  });

  it('ships the full irreversible-warning clause and human-readable dissolve source badges', () => {
    const zhClause = '课次清退一经确认永久不可撤销（且购课单仅支持正整数实收，无法 0 积分重开补回）';

    setLocale('zh-CN');
    expect(i18n.global.t('deductions.irreversibleWarning')).toBe(zhClause);
    expect(i18n.global.t('deductions.sourceTagDissolveRefund')).toBe('小班解散-退费');
    expect(i18n.global.t('deductions.sourceTagDissolveCarryover')).toBe('小班解散-结转新班');

    setLocale('en-US');
    const enWarning = i18n.global.t('deductions.irreversibleWarning');
    expect(enWarning).toContain('permanent');
    expect(enWarning).toContain(
      'course orders only accept positive integer receipts, so a zero-point re-entry is impossible'
    );
    expect(i18n.global.t('deductions.sourceTagDissolveRefund')).toBe('Group dissolve · Refund');
    expect(i18n.global.t('deductions.sourceTagDissolveCarryover')).toBe(
      'Group dissolve · Carry-over'
    );
  });
});
