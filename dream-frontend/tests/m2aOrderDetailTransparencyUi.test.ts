/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import { deleteOrderProof } from '../src/api/orders';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf(endMarker, start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe('M2A order detail — proof previews, reconciliation and parent transparency', () => {
  const apiSource = readSource('src/api/orders.ts');
  const viewSource = readSource('src/views/orders/OrderDetailView.vue');

  it('extends OrderDetailDto with the five transparency fields', () => {
    const dto = sliceBetween(apiSource, 'export interface OrderDetailDto {', '\n}');
    expect(dto).toContain('referenceLeaveQuota: number;');
    expect(dto).toContain('reconciliationSummary: OrderReconciliationSummaryDto;');
    expect(dto).toContain('hasForcePriceDiff: boolean;');
    expect(dto).toContain('isReadOnlyCollaborator: boolean;');
    expect(dto).toContain('holderMonitor: OrderHolderMonitorDto | null;');

    const summaryDto = sliceBetween(
      apiSource,
      'export interface OrderReconciliationSummaryDto {',
      '\n}'
    );
    expect(summaryDto).toContain('originalPoints: number;');
    expect(summaryDto).toContain('deductedPoints: number;');
    expect(summaryDto).toContain('deductedLessons: number;');
    expect(summaryDto).toContain('remainingEffectivePoints: number;');
    expect(summaryDto).toContain('remainingUnscheduledLessons: number;');
  });

  it('renders the server-computed reference leave quota, never a fractional recalculation', () => {
    expect(viewSource).toContain('detail.value?.referenceLeaveQuota');
    expect(viewSource).toContain('t(\'orders.leaveQuotaFormula\', { quota: leaveQuotaDisplay })');
    expect(viewSource).not.toContain('totalLessons * 0.125');
    expect(viewSource).not.toContain('.toFixed(1)');
  });

  it('renders proof thumbnails via signed private read URLs and never raw object keys', () => {
    expect(viewSource).toContain('getPrivateReadUrl({');
    expect(viewSource).toContain("resourceType: 'course_order'");
    expect(viewSource).toContain('resourceId: orderId.value');
    expect(viewSource).toContain('data-testid="proof-thumbnail"');
    expect(viewSource).toContain('proofPreviewUrl(p.objectKey)');
    expect(viewSource).toContain('data-testid="proof-preview-image"');
    expect(viewSource).toContain('showProofPreviewModal');
    expect(viewSource).toContain('proofPreviewError');
    expect(viewSource).toContain('retryProofPreviews');
    expect(viewSource).toContain('isPdfProofKey(p.objectKey)');
    expect(viewSource).toContain("t('orders.proofPdfLabel')");
    expect(viewSource).toContain('openProofPdfInNewWindow');
    expect(viewSource).toContain("window.open(url, '_blank', 'noopener,noreferrer')");
    expect(viewSource).toContain("t('orders.proofCountLimit'");

    // The PDF happy path opens the modal; window.open only runs from the modal's
    // direct user-gesture button, never from the async thumbnail click handler.
    const previewHandler = sliceBetween(
      viewSource,
      'async function openProofPreview(',
      '\n}'
    );
    expect(previewHandler).toContain('showProofPreviewModal.value = true');
    expect(previewHandler).not.toContain('window.open');
    expect(viewSource).toContain('previewProofUrl && previewProofIsPdf');
    expect(viewSource).toContain('@click="openProofPdfInNewWindow"');

    // The raw object key is never rendered as visible text.
    expect(viewSource).not.toContain('{{ p.objectKey }}');
    const template = viewSource.slice(viewSource.indexOf('<template>'));
    expect(template).not.toContain('p.objectKey }}');
  });

  it('deletes proofs only for pending manual orders when billing is editable', () => {
    expect(apiSource).toContain('export async function deleteOrderProof(');
    expect(apiSource).toContain('`${API_PREFIX}/orders/${orderId}/proofs`');
    expect(apiSource).toContain("method: 'DELETE'");
    expect(apiSource).toContain('body: JSON.stringify({ proofKey })');

    const canDeleteBlock = sliceBetween(
      viewSource,
      'const canDeleteProof = computed(',
      '\n});'
    );
    expect(canDeleteBlock).toContain("order?.status === 'PENDING_CONFIRM'");
    expect(canDeleteBlock).toContain("order?.source === 'MANUAL'");
    expect(canDeleteBlock).toContain('detail.value?.permissions.canEditBilling === true');

    expect(viewSource).toContain('v-if="canDeleteProof"');
    expect(viewSource).toContain('data-testid="proof-delete-btn"');
    expect(viewSource).toContain('openDeleteProofModal(p)');
    expect(viewSource).toContain('await deleteOrderProof(orderId.value, target.objectKey)');
    expect(viewSource).toContain('deleteProofError.value = parseApiFormError(err).summary');
    expect(viewSource).toContain("t('orders.proofDeleteDesc')");
  });

  it('renders the reconciliation summary bar with all five derived values', () => {
    expect(viewSource).toContain(
      'v-if="detail.reconciliationSummary.deductedLessons > 0"'
    );
    expect(viewSource).toContain('data-testid="reconciliation-summary-bar"');
    expect(viewSource).toContain("t('orders.reconciliationSummaryBar'");
    expect(viewSource).toContain('detail.reconciliationSummary.originalPoints');
    expect(viewSource).toContain('detail.reconciliationSummary.deductedPoints');
    expect(viewSource).toContain('detail.reconciliationSummary.deductedLessons');
    expect(viewSource).toContain(
      'detail.reconciliationSummary.remainingEffectivePoints'
    );
    expect(viewSource).toContain(
      'detail.reconciliationSummary.remainingUnscheduledLessons'
    );
  });

  it('shows a neutral note to parents and never renders forceSubmitReason for them', () => {
    expect(viewSource).toContain('v-if="isStaff && detail.order.forceSubmitReason"');
    expect(viewSource).not.toMatch(/v-if="detail\.order\.forceSubmitReason"/);
    expect(viewSource).toContain('v-if="isParentOnly && detail.hasForcePriceDiff"');
    expect(viewSource).toContain('data-testid="parent-force-price-note"');
    expect(viewSource).toContain("t('orders.parentForcePriceNeutralNote')");
  });

  it('shows the holder monitor WeChat QR only for parents with a QR key', () => {
    const canShowBlock = sliceBetween(
      viewSource,
      'const canShowHolderQr = computed(',
      '\n);'
    );
    expect(canShowBlock).toContain('isParentOnly.value');
    expect(canShowBlock).toContain('Boolean(detail.value?.holderMonitor?.wechatQrKey)');
    expect(viewSource).toContain('v-if="canShowHolderQr"');
    expect(viewSource).toContain('data-testid="holder-wechat-qr-btn"');
    expect(viewSource).toContain('<MonitorContactSheet');
    expect(viewSource).toContain(':monitor-profile-id="detail?.holderMonitor?.id ?? null"');
    expect(viewSource).toContain(':qr-key="detail?.holderMonitor?.wechatQrKey ?? null"');
    expect(viewSource).toContain(':monitor-name="detail?.holderMonitor?.displayName ?? null"');
  });

  it('gates write buttons by permissions, with read-only as a hint only', () => {
    const billingBlock = sliceBetween(
      viewSource,
      'const canManageOrderBilling = computed(',
      '\n);'
    );
    expect(billingBlock).toContain('detail.value?.permissions.canEditBilling === true');

    // The renewal/schedule edit entry must not be hidden by the collaborator hint.
    const renewalBlock = sliceBetween(
      viewSource,
      'const canEditRenewalOrder = computed(',
      '\n});'
    );
    expect(renewalBlock).not.toContain('isReadOnlyCollaborator');

    // Confirm/void/upload/delete all key off the derived billing permission.
    expect(viewSource).toContain('canManageOrderBilling &&');
    expect(viewSource).toContain('detail.order.status === \'PENDING_CONFIRM\' && canManageOrderBilling');
    expect(viewSource).toContain('detail.isReadOnlyCollaborator');
    expect(viewSource).toContain("t('orders.readOnlyCollaboratorHint')");
  });

  it('provides bilingual copy for every new user-visible string', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('orders.parentForcePriceNeutralNote')).toBe(
      '已按机构优惠/协商口径核准入账'
    );
    expect(i18n.global.t('orders.holderWechatQrBtn')).toBe('💬 微信二维码');
    expect(i18n.global.t('orders.proofDeleteTitle')).toBe('删除打款凭证');
    expect(i18n.global.t('orders.proofDeleteDesc')).toContain('不可恢复');
    expect(i18n.global.t('orders.proofPreviewFailed')).toContain('重试');
    expect(
      i18n.global.t('orders.reconciliationSummaryBar', {
        originalPoints: 800,
        deductedPoints: 200,
        deductedLessons: 4,
        remainingEffectivePoints: 600,
        remainingUnscheduledLessons: 12,
      })
    ).toContain('原始实收/待上交 800 积分 · 本单已清退 200 积分（4 节）');
    expect(i18n.global.t('orders.proofCountLimit', { count: 2, max: 5 })).toBe(
      '共 2 张 / 最多 5 张'
    );

    setLocale('en-US');
    expect(i18n.global.t('orders.parentForcePriceNeutralNote')).toContain(
      'institutional discount'
    );
    expect(i18n.global.t('orders.holderWechatQrBtn')).toBe('💬 WeChat QR');
    expect(i18n.global.t('orders.proofDeleteTitle')).toBe('Delete Payment Receipt');
    expect(i18n.global.t('orders.proofDeleteDesc')).toContain('cannot be recovered');
    expect(
      i18n.global.t('orders.reconciliationSummaryBar', {
        originalPoints: 800,
        deductedPoints: 200,
        deductedLessons: 4,
        remainingEffectivePoints: 600,
        remainingUnscheduledLessons: 12,
      })
    ).toContain('Originally received/pending handover 800 Pts');
    expect(i18n.global.t('orders.proofCountLimit', { count: 2, max: 5 })).toBe(
      '2 uploaded / 5 max'
    );
  });

  describe('deleteOrderProof API call', () => {
    const originalFetch = global.fetch;
    const originalLocalStorage = (global as any).localStorage;

    beforeEach(() => {
      (global as any).localStorage = {
        getItem: jest.fn((key: string) => (key === 'access_token' ? 'mock-jwt-token' : null)),
        setItem: jest.fn(),
        removeItem: jest.fn(),
      };
    });

    afterEach(() => {
      global.fetch = originalFetch;
      (global as any).localStorage = originalLocalStorage;
      jest.clearAllMocks();
    });

    it('sends DELETE with the proof key JSON body', async () => {
      global.fetch = jest.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { deleted: true } }),
      }) as unknown as typeof fetch;

      await deleteOrderProof('ord_000000001', 'private/dream/orders/proofs/a.webp');

      expect(global.fetch).toHaveBeenCalledWith(
        '/api/dream/v1/orders/ord_000000001/proofs',
        expect.objectContaining({
          method: 'DELETE',
          body: JSON.stringify({
            proofKey: 'private/dream/orders/proofs/a.webp',
          }),
        })
      );
    });
  });
});
