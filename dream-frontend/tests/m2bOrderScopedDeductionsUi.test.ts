/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import {
  collectDistinctOrderIds,
  matchesDeductionKeyword,
  sumFifoPrefixPoints,
} from '../src/utils/creditDeduction';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

describe('M2B v2.1 order-scoped deductions frontend suite', () => {
  it('computes exact FIFO prefix sums without averaging', () => {
    expect(sumFifoPrefixPoints([15, 15, 16], 0)).toBe(0);
    expect(sumFifoPrefixPoints([15, 15, 16], 1)).toBe(15);
    expect(sumFifoPrefixPoints([15, 15, 16], 2)).toBe(30);
    expect(sumFifoPrefixPoints([15, 15, 16], 3)).toBe(46);
    expect(sumFifoPrefixPoints([15, 15, 16], 10)).toBe(46);
    expect(sumFifoPrefixPoints([15, 15, 16], -2)).toBe(0);
  });

  it('matches originalStudentCanonicalName and distinct orderIds in ledger search', () => {
    const item = {
      id: 'ded_001',
      financeRemark: 'offline refund',
      detailJson: [
        {
          timeslotId: 'ts_1',
          orderId: 'ord_orig_001',
          holderAccountId: 'mon_1',
          priceTierPoints: 18,
          extraPrepFeePoints: 0 as const,
          totalPoints: 15,
          originalStudentCanonicalName: 'MiaArchived11',
        },
        {
          timeslotId: 'ts_2',
          orderId: 'ord_orig_002',
          holderAccountId: 'mon_1',
          priceTierPoints: 18,
          extraPrepFeePoints: 0 as const,
          totalPoints: 16,
        },
      ],
    };
    expect(matchesDeductionKeyword(item, 'LeoT08', 'miaarchived')).toBe(true);
    expect(matchesDeductionKeyword(item, 'LeoT08', 'ord_orig_002')).toBe(true);
    expect(matchesDeductionKeyword(item, 'LeoT08', 'nonexistent')).toBe(false);
    expect(collectDistinctOrderIds(item.detailJson)).toEqual(['ord_orig_001', 'ord_orig_002']);
  });

  it('wires OrderDeductionSheet with FIFO prefix sum, warnings Y/W, archived fallback, blind check, and offline guard', () => {
    const source = readSource('src/components/orders/OrderDeductionSheet.vue');
    expect(source).toContain('sumFifoPrefixPoints(line.slotPointsFifo, clampLineCount(line))');
    expect(source).toContain('data-testid="this-order-future-warning"');
    expect(source).toContain('data-testid="other-orders-future-warning"');
    expect(source).toContain('data-testid="reallocated-info-strip"');
    expect(source).toContain('data-testid="go-directed-reverse-btn"');
    expect(source).toContain('path: `/${rolePrefix.value}/orders/transfer`');
    expect(source).toContain('data-testid="archived-fallback-panel"');
    expect(source).toContain('if (!res.canDeductNormal && res.archivedFallbackEligible)');
    expect(source).toContain("mode === 'ARCHIVED_REALLOCATED'");
    expect(source).toContain('t(\'deductions.confirmOrderIdLabel\')');
    expect(source).toContain('data-testid="confirm-actual-holder-highlight"');
    expect(source).toContain('data-testid="order-deduction-blocked"');
    expect(source).toContain('ONLY_REALLOCATED_REMAINING');
    expect(source).toContain('ALL_LESSONS_SCHEDULED');
    expect(source).toContain(':disabled="isOffline"');
    expect(source).not.toContain('<style');
    expect(source).not.toContain('fixed inset-0');
  });

  it('wires OrderDetailView with 5-state distribution and OrderDeductionSheet instead of navigating to /deductions', () => {
    const source = readSource('src/views/orders/OrderDetailView.vue');
    expect(source).toContain('<OrderDeductionSheet');
    expect(source).toContain('data-testid="lesson-distribution-card"');
    expect(source).toContain('detail.lessonDistribution.unscheduledRefundableCount');
    expect(source).toContain('detail.lessonDistribution.reallocatedUnscheduledCount');
    expect(source).toContain('data-testid="deduction-non-holder-hint"');
    expect(source).not.toContain("'/admin/deductions'");
    expect(source).not.toContain("'/monitor/deductions'");
  });

  it('converts CreditDeductionsView to read-only ledger without create sheet or button', () => {
    const source = readSource('src/views/orders/CreditDeductionsView.vue');
    expect(source).toContain('data-testid="deductions-readonly-banner"');
    expect(source).toContain('data-testid="deduction-order-id-summary"');
    expect(source).not.toContain('newDeductionBtn');
    expect(source).not.toContain('createDeduction(');
    expect(source).not.toContain('previewDeduction(');
    expect(source).not.toContain('openCreateSheet');
  });

  it('wires OrdersView refundableOnly filter to server, card note, and legacy openTransfer redirect', () => {
    const source = readSource('src/views/orders/OrdersView.vue');
    expect(source).toContain('hasRefundableUnscheduled: hasRefundableUnscheduled.value ? true : undefined');
    expect(source).toContain('studentProfileId: studentProfileIdFilter.value || undefined');
    expect(source).toContain('data-testid="filter-refundable-only-btn"');
    expect(source).toContain('data-testid="order-refundable-count-note"');
    expect(source).toContain("route.query.openTransfer === '1'");
    expect(source).toContain('router.replace({ path: `/${rolePrefix.value}/orders/transfer`, query: nextQuery })');
    expect(source).toContain(':disabled="isOffline"');

    const transferSource = readSource('src/views/orders/OrderTransferView.vue');
    expect(transferSource).toContain('listReverseReallocationCandidates');
    expect(transferSource).toContain('sourceOrderId: candidate.orderId');
    expect(transferSource).toContain(':disabled="isTransferLockedByCandidate"');
    expect(transferSource).toContain('data-testid="submit-transfer-btn"');
    expect(transferSource).toContain(':disabled="isOffline"');
  });

  it('wires StudentDetailView refundable orders shortcut to /(admin|monitor)/orders?studentProfileId=...&refundableOnly=1', () => {
    const source = readSource('src/views/students/StudentDetailView.vue');
    expect(source).toContain("props.role === 'admin' ? '/admin/orders' : '/monitor/orders'");
    expect(source).toContain("query: { studentProfileId, refundableOnly: '1' }");
    expect(source).not.toContain("'/admin/deductions'");
    expect(source).not.toContain("'/monitor/deductions'");
  });

  it('exports new order-scoped API functions and DTOs in src/api/orders.ts', () => {
    const api = readSource('src/api/orders.ts');
    expect(api).toContain('export async function previewOrderDeduction(');
    expect(api).toContain('/orders/${orderId}/deductions/preview');
    expect(api).toContain('export async function listReverseReallocationCandidates(');
    expect(api).toContain('/orders/transfer/reverse-candidates?');
    expect(api).toContain("if (params.hasRefundableUnscheduled === true)");
    expect(api).toContain('sourceOrderId?: string;');
    expect(api).toContain('confirmValue: string;');
  });

  it('ships matching zh-CN and en-US copy for new error codes and UI strings without currency terms', () => {
    const newErrorCodes = [
      'ORDER_NOT_REFUNDABLE',
      'ARCHIVED_FALLBACK_NOT_ALLOWED',
      'REALLOCATION_SOURCE_ORDER_MISMATCH',
      'CLIENT_UPGRADE_REQUIRED',
    ];
    for (const loc of ['zh-CN', 'en-US'] as const) {
      setLocale(loc);
      for (const code of newErrorCodes) {
        const msg = i18n.global.t(`errors.${code}`);
        expect(msg).not.toBe(`errors.${code}`);
        expect(msg).not.toMatch(/人民币|¥|元/);
      }
      expect(i18n.global.t('deductions.ledgerReadonlyBanner')).not.toMatch(/人民币|¥|元/);
      expect(i18n.global.t('orders.filterRefundableOnly')).not.toMatch(/人民币|¥|元/);
      expect(i18n.global.t('orders.transferReverseRegularOption')).not.toMatch(/人民币|¥|元/);
    }
  });
});
