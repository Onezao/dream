/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import type { TransferOrderDto } from '../src/api/finance';
import {
  isImageProofKey,
  matchesTransferOrderKeyword,
  proofFileName,
  resolveTransferCardVariant,
  sortTransferOrdersByPriority,
  TRANSFER_STATUS_PRIORITY,
} from '../src/utils/transferOrder';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

function makeOrder(overrides: Partial<TransferOrderDto> = {}): TransferOrderDto {
  return {
    id: 'tr_000000001',
    orderNo: 'TO20260406001',
    orderType: 'WEEKLY',
    holderAccountId: 'acc_monitor_1',
    weekStartDate: '2026-03-30',
    weekEndDate: '2026-04-05',
    status: 'DRAFT_PENDING_PAY',
    totalPoints: 120,
    prePooledPoints: 0,
    cashDuePoints: 120,
    totalSlotCount: 4,
    proofFileKeys: [],
    proxySubmittedBy: null,
    proxyNote: null,
    rejectReason: null,
    voidReason: null,
    approvedBy: null,
    approvedAt: null,
    dueAt: null,
    createdAt: '2026-04-06T00:00:00.000Z',
    updatedAt: '2026-04-06T00:00:00.000Z',
    ...overrides,
  };
}

describe('M5A closure — transfer order list helpers', () => {
  it('orders by pending confirm → draft → completed → voided, then createdAt DESC and id DESC', () => {
    const orders = [
      makeOrder({ id: 'tr_void', status: 'VOIDED', createdAt: '2026-04-06T03:00:00.000Z' }),
      makeOrder({ id: 'tr_done', status: 'COMPLETED_DEPOSITED' }),
      makeOrder({ id: 'tr_draft_old', status: 'DRAFT_PENDING_PAY', createdAt: '2026-04-05T00:00:00.000Z' }),
      makeOrder({ id: 'tr_draft_new', status: 'DRAFT_PENDING_PAY', createdAt: '2026-04-06T00:00:00.000Z' }),
      makeOrder({ id: 'tr_confirm', status: 'PENDING_CONFIRM', createdAt: '2026-04-01T00:00:00.000Z' }),
    ];

    const sorted = sortTransferOrdersByPriority(orders);

    expect(sorted.map((order) => order.id)).toEqual([
      'tr_confirm',
      'tr_draft_new',
      'tr_draft_old',
      'tr_done',
      'tr_void',
    ]);
    // Input is not mutated.
    expect(orders[0].id).toBe('tr_void');
    expect(TRANSFER_STATUS_PRIORITY.PENDING_CONFIRM).toBeLessThan(
      TRANSFER_STATUS_PRIORITY.DRAFT_PENDING_PAY
    );
    expect(TRANSFER_STATUS_PRIORITY.DRAFT_PENDING_PAY).toBeLessThan(
      TRANSFER_STATUS_PRIORITY.COMPLETED_DEPOSITED
    );
    expect(TRANSFER_STATUS_PRIORITY.COMPLETED_DEPOSITED).toBeLessThan(
      TRANSFER_STATUS_PRIORITY.VOIDED
    );
  });

  it('falls back to id DESC when status and createdAt tie', () => {
    const same = '2026-04-06T00:00:00.000Z';
    const sorted = sortTransferOrdersByPriority([
      makeOrder({ id: 'tr_a', status: 'PENDING_CONFIRM', createdAt: same }),
      makeOrder({ id: 'tr_b', status: 'PENDING_CONFIRM', createdAt: same }),
    ]);
    expect(sorted.map((order) => order.id)).toEqual(['tr_b', 'tr_a']);
  });

  it('matches trimmed keywords against order number and holder display name', () => {
    const order = makeOrder({ orderNo: 'TO20260406001' });

    expect(matchesTransferOrderKeyword(order, 'Alice Monitor', '   ')).toBe(true);
    expect(matchesTransferOrderKeyword(order, 'Alice Monitor', '20260406')).toBe(true);
    expect(matchesTransferOrderKeyword(order, 'Alice Monitor', 'alice')).toBe(true);
    expect(matchesTransferOrderKeyword(order, 'Alice Monitor', 'bob')).toBe(false);
    expect(matchesTransferOrderKeyword(order, 'Alice Monitor', 'TO2026')).toBe(true);
  });

  it('maps card variants by status only (overdue/reject never changes the variant)', () => {
    expect(resolveTransferCardVariant({ status: 'DRAFT_PENDING_PAY' })).toBe('archived');
    expect(resolveTransferCardVariant({ status: 'VOIDED' })).toBe('archived');
    expect(resolveTransferCardVariant({ status: 'PENDING_CONFIRM' })).toBe('amber');
    expect(resolveTransferCardVariant({ status: 'COMPLETED_DEPOSITED' })).toBe('neutral');
  });

  it('detects image proof keys and extracts a safe display file name', () => {
    expect(isImageProofKey('proofs/2026/receipt.JPG')).toBe(true);
    expect(isImageProofKey('proofs/2026/receipt.jpeg')).toBe(true);
    expect(isImageProofKey('proofs/2026/receipt.png')).toBe(true);
    expect(isImageProofKey('proofs/2026/receipt.webp?sig=abc')).toBe(true);
    expect(isImageProofKey('proofs/2026/receipt.pdf')).toBe(false);
    expect(isImageProofKey('proofs/2026/no-extension')).toBe(false);

    expect(proofFileName('proofs/2026/04/receipt-01.png')).toBe('receipt-01.png');
    expect(proofFileName('proofs/2026/04/receipt-01.pdf?token=x')).toBe('receipt-01.pdf');
    expect(proofFileName('receipt.png')).toBe('receipt.png');
  });
});

describe('M5A closure — TransferOrdersView source wiring', () => {
  const viewSource = readSource('src/views/finance/TransferOrdersView.vue');
  const apiSource = readSource('src/api/finance.ts');

  it('removes the inline quick-approve action, modal, and approve API import', () => {
    expect(viewSource).not.toContain('approveTransferOrder');
    expect(viewSource).not.toContain('openQuickApproveModal');
    expect(viewSource).not.toContain('showQuickApproveModal');
    expect(viewSource).not.toContain('quickApproveOrder');
    expect(viewSource).not.toContain('<DreamModal');
  });

  it('sorts the filtered list through the priority helper and uses the card variant helper', () => {
    expect(viewSource).toContain('sortTransferOrdersByPriority(list)');
    expect(viewSource).toContain(':variant="resolveTransferCardVariant(order)"');
    expect(viewSource).toContain('matchesTransferOrderKeyword(');
  });

  it('debounces the admin search for 300ms and hides it from monitors', () => {
    expect(viewSource).toContain('SEARCH_DEBOUNCE_MS = 300');
    expect(viewSource).toContain('setTimeout(');
    expect(viewSource).toContain('v-if="isAdmin"');
    expect(viewSource).toContain('searchTransferPlaceholder');
  });

  it('shows monitors their own pending confirmation hint bar', () => {
    expect(viewSource).toContain('data-testid="monitor-pending-hint"');
    expect(viewSource).toContain('monitorPendingHint');
    expect(viewSource).toContain("o.status === 'PENDING_CONFIRM'");
  });

  it('loads the resignation preview for admin-selected monitors without blocking creation', () => {
    expect(viewSource).toContain('getResignationHandoverPreview');
    expect(viewSource).toContain('handover-preview-cards');
    expect(viewSource).toContain('handover-blocking-warning');
    expect(viewSource).toContain('selectedMonitor.value?.accountId');
    expect(viewSource).toContain(':disabled="!selectedMonitorId"');
    expect(apiSource).toContain(
      '`${API_PREFIX}/finance/resignation-handover/preview?${qs.toString()}`'
    );
  });

  it('never renders raw proof object keys in the list', () => {
    expect(viewSource).not.toContain('proofFileKeys[');
    expect(viewSource).not.toContain('proofFileKeys.join');
    expect(viewSource).not.toContain('proofFileKeys.map');
  });

  it('provides bilingual copy for the new list labels', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('m5.searchTransferPlaceholder')).toBe('搜索班长姓名或单号');
    expect(i18n.global.t('m5.monitorPendingHint', { count: 3 })).toBe(
      '待平台审核/待确认交割 3 单'
    );
    expect(i18n.global.t('m5.handoverUnscheduled')).toBe('待排课节');
    expect(i18n.global.t('m5.handoverCountPoints', { count: 2, points: 40 })).toBe(
      '2 节 · 40 积分'
    );
    expect(i18n.global.t('m5.handoverBlockingTransfer', { count: 1 })).toContain(
      '待核查转账单'
    );

    setLocale('en-US');
    expect(i18n.global.t('m5.searchTransferPlaceholder')).toBe(
      'Search monitor name or order no'
    );
    expect(i18n.global.t('m5.monitorPendingHint', { count: 3 })).toContain('3');
    expect(i18n.global.t('m5.handoverUnscheduled')).toBe('Unscheduled');
    expect(i18n.global.t('m5.handoverCountPoints', { count: 2, points: 40 })).toBe(
      '2 lessons · 40 Pts'
    );
    expect(i18n.global.t('m5.handoverBlockingOrder', { count: 1 })).toContain(
      'pending order'
    );
  });
});

describe('M5A closure — TransferOrderDetailView dual-view and private preview', () => {
  const detailSource = readSource('src/views/finance/TransferOrderDetailView.vue');
  const quickTilesSource = readSource('src/components/workspace/quickTiles.ts');

  it('resolves private proof read URLs through the transfer_order resource contract', () => {
    expect(detailSource).toContain('getPrivateReadUrl');
    expect(detailSource).toContain("resourceType: 'transfer_order'");
    expect(detailSource).toContain('resourceId: orderId.value');
    expect(detailSource).toContain('loadProofReadUrls(res.order.proofFileKeys)');
  });

  it('previews images in a DreamModal and offers an open-PDF action for PDF receipts', () => {
    expect(detailSource).toContain('isImageProofKey');
    expect(detailSource).toContain('proofPreviewModalVisible');
    expect(detailSource).toContain('m5.proofPreviewTitle');
    expect(detailSource).toContain('openProofPreview(key)');
    expect(detailSource).toContain('m5.openPdf');
    expect(detailSource).toContain('target="_blank"');
  });

  it('renders only file names in the receipt list and never raw object keys', () => {
    expect(detailSource).toContain('proofFileName(key)');
    expect(detailSource).not.toContain("key.split('/')");
    expect(detailSource).not.toContain('{{ key }}');
    expect(detailSource).not.toContain('{{ order.proofFileKeys }}');
    expect(detailSource).not.toContain('proofFileKeys.join');
  });

  it('disables submit-proof confirmation only when cash is due and no receipt is uploaded', () => {
    expect(detailSource).toContain(
      ':disabled="(detail?.order.cashDuePoints ?? 0) > 0 && uploadedProofKeys.length === 0"'
    );
    expect(detailSource).not.toContain(':disabled="uploadedProofKeys.length === 0"');
    expect(detailSource).not.toContain(':disabled="detail.order.cashDuePoints > 0');
  });

  it('offers direct reconcile as the primary draft action when cash due is zero', () => {
    expect(detailSource).toContain('m5.directReconcileConfirm');
    expect(detailSource).toContain(
      'v-if="isPermanentSuperAdmin && detail.order.cashDuePoints === 0"'
    );
    expect(detailSource).toContain('directReconcileTransferOrder');
    expect(detailSource).toContain('handleDirectReconcile');
    expect(detailSource).toContain('openDirectReconcileModal');
    expect(detailSource).not.toContain('m5.directReconcile"');
  });

  it('renders the dual-view ledger fields for students and teachers', () => {
    for (const field of [
      'studentCanonicalName',
      'actualStudentCanonicalName',
      'payingParentName',
      'teacherPriceTierPoints',
      'isSubstitute',
      'originalTeacherName',
      'classDissolved',
      'className',
    ]) {
      expect(detailSource).toContain(field);
    }
    expect(detailSource).toContain('m5.studentOriginalActualNote');
    expect(detailSource).toContain('m5.payingParentLabel');
    expect(detailSource).toContain('group.items[0].payingParentName');
    expect(detailSource).toContain('m5.classDissolvedBadge');
    expect(detailSource).toContain('m5.substituteBadge');
    expect(detailSource).toContain('resolveTeacherName(item)');
  });

  it('renders archive and corporate bank details without raw JSON', () => {
    expect(detailSource).toContain('corporateBankInfo');
    expect(detailSource).toContain('approvedByName');
    expect(detailSource).toContain('formatArchiveTime(detail.order.approvedAt)');
    expect(detailSource).toContain('voidReasonArchive');
    expect(detailSource).not.toContain('JSON.stringify(detail.corporateBankInfo');
  });

  it('retires the all-school anomaly dashboard quick tile in favor of courseware management', () => {
    expect(quickTilesSource).not.toContain(
      'TODO: replace with the all-school anomaly dashboard'
    );
    expect(quickTilesSource).not.toContain("to: '/dispatch/today?onlyAnomaly=true'");
    expect(quickTilesSource).not.toContain("badgeKey: 'abnormalRollback'");
    expect(quickTilesSource).toContain("to: '/admin/coursewares'");
    expect(quickTilesSource).toContain("labelKey: 'home.quick.coursewareManage'");
  });

  it('provides bilingual copy for the detail view additions', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('m5.directReconcileConfirm')).toBe('核对并确认核销入账');
    expect(i18n.global.t('m5.classDissolvedBadge')).toBe('已提前解散');
    expect(i18n.global.t('m5.substituteBadge')).toBe('代上课');
    expect(
      i18n.global.t('m5.studentOriginalActualNote', { original: 'Alice', actual: 'Bob' })
    ).toBe('(原出资学员: Alice，实际授课学员: Bob)');
    expect(i18n.global.t('m5.corporateBankTitle')).toBe('对公收款账号');
    expect(i18n.global.t('m5.payingParentLabel', { name: 'Parent Chen' })).toBe(
      '出资家长：Parent Chen'
    );

    setLocale('en-US');
    expect(i18n.global.t('m5.directReconcileConfirm')).toContain('Write-off');
    expect(i18n.global.t('m5.classDissolvedBadge')).toBe('Dissolved Early');
    expect(i18n.global.t('m5.substituteBadge')).toBe('Substitute');
    expect(
      i18n.global.t('m5.studentOriginalActualNote', { original: 'Alice', actual: 'Bob' })
    ).toContain('Original payer student: Alice');
    expect(i18n.global.t('m5.corporateBankTitle')).toBe('Corporate Collection Account');
    expect(i18n.global.t('m5.payingParentLabel', { name: 'Parent Chen' })).toBe(
      'Payer: Parent Chen'
    );
  });
});
