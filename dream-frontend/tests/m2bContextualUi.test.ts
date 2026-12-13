/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

describe('M2B contextual deduction entries and parent transparency', () => {
  const ordersView = readSource('src/views/orders/OrdersView.vue');
  const orderDetailView = readSource('src/views/orders/OrderDetailView.vue');
  const studentDrawer = readSource('src/views/students/StudentDrawer.vue');
  const parentAssetsView = readSource('src/views/workspace/ParentAssetsView.vue');
  const ordersApi = readSource('src/api/orders.ts');
  const workspaceApi = readSource('src/api/workspace.ts');

  it('defines hasDeduction and enriched deduction-slice fields in the orders API', () => {
    expect(ordersApi).toContain('hasDeduction?: boolean;');
    const sliceBlock = ordersApi.slice(
      ordersApi.indexOf('export interface CreditDeductionOrderSliceDto'),
      ordersApi.indexOf('export interface RenewalHoldDto')
    );
    expect(sliceBlock).toContain('createdAt: string;');
    expect(sliceBlock).toContain('operatorName: string;');
    expect(sliceBlock).toContain('financeRemark: string;');
  });

  it('shows the contains-deduction badge only for PAID orders with hasDeduction === true', () => {
    expect(ordersView).toContain("order.status === 'PAID' && order.hasDeduction === true");
    expect(ordersView).toContain('orders.containsDeductionBadge');
    expect(ordersView).toContain('data-testid="contains-deduction-badge"');
  });

  it('renders slice createdAt, operatorName, and financeRemark read-only on order detail', () => {
    expect(orderDetailView).toContain('slice.createdAt');
    expect(orderDetailView).toContain('slice.operatorName');
    expect(orderDetailView).toContain('slice.financeRemark');
    expect(orderDetailView).toContain('orders.sliceOperatorLabel');
    expect(orderDetailView).toContain('orders.sliceFinanceRemarkLabel');
    expect(orderDetailView).toContain('data-testid="deduction-slice-row"');
    // Parent sees the slice rows as read-only: no deduction creation entry point.
    expect(orderDetailView).not.toContain('createDeduction');
  });

  it('shows the 1v1 staff entry only for PAID ONE_ON_ONE orders with a student profile', () => {
    expect(orderDetailView).toContain("order?.orderKind === 'ONE_ON_ONE'");
    expect(orderDetailView).toContain("order?.status === 'PAID'");
    expect(orderDetailView).toContain('Boolean(order?.studentProfileId)');
    expect(orderDetailView).toContain('canEnterDeduction');
    expect(orderDetailView).toContain('goDeductionEntry');
    expect(orderDetailView).toContain("'/admin/deductions'");
    expect(orderDetailView).toContain("'/monitor/deductions'");
    expect(orderDetailView).toContain('query: { studentProfileId }');
  });

  it('exposes the student drawer deduction entry for admin/monitor on active profiles', () => {
    expect(studentDrawer).toContain("props.role === 'admin' || props.role === 'monitor'");
    expect(studentDrawer).toContain('canEnterDeductions');
    expect(studentDrawer).toContain('drawer-deduction-entry-btn');
    expect(studentDrawer).toContain('deductions.entryFromStudent');
    expect(studentDrawer).toContain('goToDeductions');
    expect(studentDrawer).toContain("emit('close')");
    expect(studentDrawer).toContain("'/admin/deductions'");
    expect(studentDrawer).toContain("'/monitor/deductions'");
    expect(studentDrawer).toContain('query: { studentProfileId }');
  });

  it('adds totalPoints and financeRemark to workspace movements', () => {
    expect(workspaceApi).toContain('totalPoints: number;');
    expect(workspaceApi).toContain('financeRemark: string;');
  });

  it('renders movement points and finance remark on parent assets without currency wording', () => {
    expect(parentAssetsView).toContain('mov.totalPoints');
    expect(parentAssetsView).toContain('mov.financeRemark');
    expect(parentAssetsView).toContain("t('orders.lessonsUnit')");
    expect(parentAssetsView).toContain("t('orders.pointsUnit')");
    expect(parentAssetsView).not.toContain('人民币');
    expect(parentAssetsView).not.toContain('元');
    expect(parentAssetsView).not.toContain('¥');
    expect(parentAssetsView).not.toContain('￥');
    expect(parentAssetsView).not.toContain('<style');
    expect(parentAssetsView).not.toContain('fixed inset-0');
  });

  it('ships matching zh/en copy for contextual deduction keys', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('orders.containsDeductionBadge')).toBe('含清退');
    expect(i18n.global.t('orders.deductionEntryBtn')).toBe('课时清退/扣减');
    expect(i18n.global.t('orders.sliceOperatorLabel')).toBe('经办人');
    expect(i18n.global.t('orders.sliceFinanceRemarkLabel')).toBe('财务备注');
    expect(i18n.global.t('deductions.entryFromStudent')).toBe('课时清退/扣减');

    setLocale('en-US');
    expect(i18n.global.t('orders.containsDeductionBadge')).toBe('Includes write-off');
    expect(i18n.global.t('orders.deductionEntryBtn')).toBe('Credit Write-off');
    expect(i18n.global.t('orders.sliceOperatorLabel')).toBe('Operator');
    expect(i18n.global.t('orders.sliceFinanceRemarkLabel')).toBe('Finance Remark');
    expect(i18n.global.t('deductions.entryFromStudent')).toBe('Credit Write-off');
  });
});
