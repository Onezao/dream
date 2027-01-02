/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../../src/i18n';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '../..', relativePath), 'utf8');
}

describe('ClassDetailView (M1C), ClassFormView (F4) & ClassManagementView slimming contract', () => {
  const detailSource = readSource('src/views/classes/ClassDetailView.vue');
  const formSource = readSource('src/views/classes/ClassFormView.vue');
  const listSource = readSource('src/views/classes/ClassManagementView.vue');
  const routerSource = readSource('src/router/index.ts');

  it('registers admin and monitor class routes with static /new before dynamic /:id', () => {
    for (const prefix of ['admin', 'monitor']) {
      const createIdx = routerSource.indexOf(`path: '/${prefix}/classes/new'`);
      const editIdx = routerSource.indexOf(`path: '/${prefix}/classes/:id/edit'`);
      const detailIdx = routerSource.indexOf(`path: '/${prefix}/classes/:id'`);
      expect(createIdx).toBeGreaterThan(-1);
      expect(editIdx).toBeGreaterThan(-1);
      expect(detailIdx).toBeGreaterThan(-1);
      expect(createIdx).toBeLessThan(detailIdx);
      expect(editIdx).toBeLessThan(detailIdx);
    }
    expect(routerSource).toContain("import('../views/classes/ClassFormView.vue')");
    expect(routerSource).toContain("import('../views/classes/ClassDetailView.vue')");
    expect(routerSource).toContain("name: 'admin-class-create'");
    expect(routerSource).toContain("name: 'admin-class-edit'");
    expect(routerSource).toContain("name: 'admin-class-detail'");
    expect(routerSource).toContain("name: 'monitor-class-create'");
    expect(routerSource).toContain("name: 'monitor-class-edit'");
    expect(routerSource).toContain("name: 'monitor-class-detail'");
  });

  it('slims ClassManagementView by removing all 3 heavy drawers and routing to dedicated pages', () => {
    expect(listSource).not.toContain('DreamBottomSheet');
    expect(listSource).not.toContain('showClassModal');
    expect(listSource).not.toContain('showMembersDrawer');
    expect(listSource).not.toContain('showProgressDrawer');
    expect(listSource).not.toContain('showPrivacyModal');
    expect(listSource).not.toContain('showRemoveStudentConfirmModal');
    expect(listSource).not.toContain('showDissolveModal');
    expect(listSource).toContain('router.push(`/${rolePrefix.value}/classes/new`)');
    expect(listSource).toContain('router.push(`/${rolePrefix.value}/classes/${item.id}`)');
    expect(listSource).toContain('router.push(`/${rolePrefix.value}/classes/${item.id}/edit`)');
  });

  it('ClassDetailView handles 403/404 with DreamEntityErrorState and preserves privacy confirmation retry loop', () => {
    expect(detailSource).toContain('getClassById(id)');
    expect(detailSource).toContain('listClassStudents(id');
    expect(detailSource).toContain("listLearningProgress('CLASS', id)");
    expect(detailSource).toContain("listCoursewares('ACTIVE')");
    expect(detailSource).toContain('<DreamEntityErrorState');
    expect(detailSource).toContain("if (status === 403) return 'forbidden'");
    expect(detailSource).toContain("if (status === 404) return 'not_found'");
    expect(detailSource).toContain('@back="goBackToList"');

    // Privacy confirmation modal & retry loop
    expect(detailSource).toContain('showPrivacyModal');
    expect(detailSource).toContain('extractPrivacyConfirmWords(err)');
    expect(detailSource).toContain('confirmMatchedWords: confirmWords');
    expect(detailSource).toContain('confirmPrivacyAndRetry');
    expect(detailSource).toContain('sensitiveModalError');

    // Centered confirmation modals for remove / archive / dissolve
    expect(detailSource).toContain('showRemoveStudentConfirmModal');
    expect(detailSource).toContain('showArchiveConfirmModal');
    expect(detailSource).toContain('showDissolveModal');
    expect(detailSource).toContain('dissolveDisclaimerAccepted');

    // UI hygiene
    expect(detailSource).toContain('usePageHeaderStore()');
    expect(detailSource).not.toContain('DreamBottomSheet');
    expect(detailSource).not.toContain('<style');
    expect(detailSource).not.toContain('fixed inset-0');
    expect(detailSource).not.toContain('<select');
  });

  it('ClassFormView uses useUnsavedChangesGuard with baseline reset on edit and replace on create', () => {
    expect(formSource).toContain('useUnsavedChangesGuard');
    expect(formSource).toContain('resetBaseline()');
    expect(formSource).toContain('markClean()');
    expect(formSource).toContain('showLeaveModal');
    expect(formSource).toContain('cancelLeave');
    expect(formSource).toContain('confirmLeave');
    expect(formSource).toContain('<DreamEntityErrorState');
    expect(formSource).toContain('getClassById(editingClassId.value)');
    expect(formSource).toContain('await router.replace(`/${rolePrefix.value}/classes/${created.id}`)');
    expect(formSource).toContain('router.back()');

    // UI hygiene
    expect(formSource).toContain('usePageHeaderStore()');
    expect(formSource).not.toContain('<style');
    expect(formSource).not.toContain('<select');
  });

  it('ships zh-CN and en-US i18n keys for class detail and governance sections', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('classes.detailTitle')).toBe('小班详情');
    expect(i18n.global.t('classes.viewDetailBtn')).toBe('查看详情');
    expect(i18n.global.t('classes.sectionGovernance')).toBe('状态治理');

    setLocale('en-US');
    expect(i18n.global.t('classes.detailTitle')).toBe('Class Detail');
    expect(i18n.global.t('classes.viewDetailBtn')).toBe('View Detail');
    expect(i18n.global.t('classes.sectionGovernance')).toBe('Status Governance');
  });
});
