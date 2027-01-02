/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../../src/i18n';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '../..', relativePath), 'utf8');
}

describe('DeductionDetailView & DreamEntityErrorState contract', () => {
  const detailSource = readSource('src/views/orders/DeductionDetailView.vue');
  const errorStateSource = readSource('src/components/ui/DreamEntityErrorState.vue');
  const uiIndexSource = readSource('src/components/ui/index.ts');
  const routerSource = readSource('src/router/index.ts');
  const listSource = readSource('src/views/orders/CreditDeductionsView.vue');

  it('registers /deductions/:id lazy route for admin and monitor', () => {
    expect(routerSource).toContain("path: '/deductions/:id'");
    expect(routerSource).toContain("name: 'deduction-detail'");
    expect(routerSource).toContain("import('../views/orders/DeductionDetailView.vue')");
    expect(routerSource).toContain("allowedRoles: ['admin', 'monitor']");
    expect(routerSource).toContain("backTo: '/admin/deductions'");
  });

  it('navigates from CreditDeductionsView card to /deductions/:id instead of opening bottom sheet', () => {
    expect(listSource).toContain('router.push(`/deductions/${item.id}`)');
    expect(listSource).not.toContain('showDetailSheet');
    expect(listSource).not.toContain('DreamBottomSheet');
  });

  it('exports DreamEntityErrorState from ui index with Tailwind-only centered card and primary back action', () => {
    expect(uiIndexSource).toContain(
      "export { default as DreamEntityErrorState } from './DreamEntityErrorState.vue';"
    );
    expect(errorStateSource).toContain("kind: DreamEntityErrorKind");
    expect(errorStateSource).toContain("'not_found' | 'forbidden' | 'error'");
    expect(errorStateSource).toContain("emit('back')");
    expect(errorStateSource).toContain('variant="primary"');
    expect(errorStateSource).not.toContain('<style');
    expect(errorStateSource).not.toContain('text-slate-400');
  });

  it('sets role-aware fallback back path via usePageHeaderStore and has no second back bar in body', () => {
    expect(detailSource).toContain('usePageHeaderStore()');
    expect(detailSource).toContain(
      "isAdmin.value ? '/admin/deductions' : '/monitor/deductions'"
    );
    expect(detailSource).toContain('pageHeaderStore.setOverride');
    expect(detailSource).toContain('pageHeaderStore.reset()');
    expect(detailSource).toContain('onBack: handleBack');
  });

  it('maps 403/404/error to DreamEntityErrorState and returns to role-specific list', () => {
    expect(detailSource).toContain('<DreamEntityErrorState');
    expect(detailSource).toContain("if (status === 403) return 'forbidden'");
    expect(detailSource).toContain("if (status === 404) return 'not_found'");
    expect(detailSource).toContain("if (code.includes('FORBIDDEN')) return 'forbidden'");
    expect(detailSource).toContain("if (code.includes('NOT_FOUND')) return 'not_found'");
    expect(detailSource).toContain('@back="goBackToList"');
  });

  it('renders read-only summary, remark, clickable slices jumping to /orders/:orderId, and proof previews', () => {
    expect(detailSource).toContain('getDeductionDetail(id)');
    expect(detailSource).toContain('detailData.deduction.totalLessons');
    expect(detailSource).toContain('detailData.deduction.totalPoints');
    expect(detailSource).toContain('detailData.deduction.financeRemark');
    expect(detailSource).toContain('detailData.deduction.createdAt');
    expect(detailSource).toContain('resolveHolderName(detailData.deduction.operatorAccountId, detailData.operatorName)');
    expect(detailSource).toContain('router.push(`/orders/${orderId}`)');
    expect(detailSource).toContain('openOrderDetail(slice.orderId)');
    expect(detailSource).toContain('DreamImagePreviewModal');
    expect(detailSource).toContain("resourceType: 'credit_deduction'");
    expect(detailSource).not.toContain('real_name');
    expect(detailSource).not.toContain('realName');
    expect(detailSource).not.toContain('<style');
    expect(detailSource).not.toContain('fixed inset-0');
    expect(detailSource).not.toContain('<select');
  });

  it('ships zh-CN and en-US i18n keys for unsavedChanges and entityError', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('unsavedChanges.title')).toBeTruthy();
    expect(i18n.global.t('unsavedChanges.description')).toContain('尚未保存');
    expect(i18n.global.t('unsavedChanges.stayBtn')).toBe('继续填写');
    expect(i18n.global.t('unsavedChanges.leaveBtn')).toBe('确认离开');
    expect(i18n.global.t('entityError.notFoundTitle')).toBeTruthy();
    expect(i18n.global.t('entityError.forbiddenTitle')).toBeTruthy();
    expect(i18n.global.t('entityError.errorTitle')).toBeTruthy();
    expect(i18n.global.t('entityError.backToList')).toBe('返回列表');
    expect(i18n.global.t('deductions.createdAtLabel')).toBe('创建时间');
    expect(i18n.global.t('deductions.viewOrderDetail')).toBe('查看原购课单');

    setLocale('en-US');
    expect(i18n.global.t('unsavedChanges.title')).toBeTruthy();
    expect(i18n.global.t('unsavedChanges.stayBtn')).toBe('Keep Editing');
    expect(i18n.global.t('unsavedChanges.leaveBtn')).toBe('Leave');
    expect(i18n.global.t('entityError.notFoundTitle')).toBeTruthy();
    expect(i18n.global.t('entityError.forbiddenTitle')).toBeTruthy();
    expect(i18n.global.t('entityError.errorTitle')).toBeTruthy();
    expect(i18n.global.t('entityError.backToList')).toBe('Back to List');
    expect(i18n.global.t('deductions.createdAtLabel')).toBe('Created At');
    expect(i18n.global.t('deductions.viewOrderDetail')).toBe('View Order');
  });
});
