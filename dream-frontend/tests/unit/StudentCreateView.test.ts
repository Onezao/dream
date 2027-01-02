/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '../..', relativePath), 'utf8');
}

describe('StudentCreateView (F3) & StudentListView slimming contract', () => {
  const createSource = readSource('src/views/students/StudentCreateView.vue');
  const listSource = readSource('src/views/students/StudentListView.vue');
  const routerSource = readSource('src/router/index.ts');

  it('registers role-isolated /students/new routes with static /new before dynamic /:id', () => {
    const roles = [
      { prefix: 'parent', name: 'parent-student-create', titleKey: 'students.createOfficialTitle' },
      { prefix: 'monitor', name: 'monitor-student-create', titleKey: 'students.createTrialTitle' },
      { prefix: 'admin', name: 'admin-student-create', titleKey: 'students.createTrialTitle' },
    ];

    for (const { prefix, name, titleKey } of roles) {
      const listIdx = routerSource.indexOf(`path: '/${prefix}/students'`);
      const createIdx = routerSource.indexOf(`path: '/${prefix}/students/new'`);
      const detailIdx = routerSource.indexOf(`path: '/${prefix}/students/:id'`);

      expect(listIdx).toBeGreaterThan(-1);
      expect(createIdx).toBeGreaterThan(listIdx);
      expect(detailIdx).toBeGreaterThan(createIdx);

      const routeBlock = routerSource.slice(createIdx, detailIdx);
      expect(routeBlock).toContain(`name: '${name}'`);
      expect(routeBlock).toContain("import('../views/students/StudentCreateView.vue')");
      expect(routeBlock).toContain(`allowedRoles: ['${prefix}']`);
      expect(routeBlock).toContain(`titleKey: '${titleKey}'`);
      expect(routeBlock).toContain(`backTo: '/${prefix}/students'`);
    }
  });

  it('slims StudentListView by removing both create bottom sheets and routing to /students/new', () => {
    expect(listSource).not.toContain('DreamBottomSheet');
    expect(listSource).not.toContain('officialModalVisible');
    expect(listSource).not.toContain('trialModalVisible');
    expect(listSource).not.toContain('AvatarCropperModal');
    expect(listSource).not.toContain('submitOfficialModal');
    expect(listSource).not.toContain('submitTrialModal');
    expect(listSource).not.toContain('createParentStudent');
    expect(listSource).not.toContain('createAdminTrialStudent');
    expect(listSource).not.toContain('createMonitorTrialStudent');

    // Keeps lightweight modals (self-claim & claim-by-email)
    expect(listSource).toContain('selfClaimModalVisible');
    expect(listSource).toContain('claimEmailModalVisible');

    // Navigates to dedicated create routes
    expect(listSource).toContain("router.push('/parent/students/new')");
    expect(listSource).toContain('router.push(`/${rolePrefix}/students/new`)');
  });

  it('locks StudentCreateView mode strictly by route.path and never trusts query.mode', () => {
    expect(createSource).toContain("if (path.startsWith('/admin/')) return 'admin';");
    expect(createSource).toContain("if (path.startsWith('/monitor/')) return 'monitor';");
    expect(createSource).toContain("return 'parent';");
    expect(createSource).toContain("const isOfficialMode = computed(() => role.value === 'parent');");
    expect(createSource).not.toContain('route.query.mode');
    expect(createSource).not.toContain('query.mode');
  });

  it('wires useUnsavedChangesGuard, context sync, and router.replace to student detail', () => {
    expect(createSource).toContain('useUnsavedChangesGuard');
    expect(createSource).toContain('resetBaseline()');
    expect(createSource).toContain('markClean()');
    expect(createSource).toContain('showLeaveModal');
    expect(createSource).toContain('cancelLeave');
    expect(createSource).toContain('confirmLeave');
    expect(createSource).toContain('createParentStudent');
    expect(createSource).toContain('createAdminTrialStudent');
    expect(createSource).toContain('createMonitorTrialStudent');
    expect(createSource).toContain('await authStore.fetchDreamContext().catch(() => null)');
    expect(createSource).toContain('await router.replace(`/${role.value}/students/${created.id}`)');

    // Preserves full feature parity for both modes
    expect(createSource).toContain('checkNicknameAvailability');
    expect(createSource).toContain('StudentClassinQrField');
    expect(createSource).toContain('AvatarCropperModal');
    expect(createSource).toContain('DreamImagePreviewModal');
    expect(createSource).toContain('validateContactInfo');
    expect(createSource).toContain('trialMode');
    expect(createSource).toContain("students.trial30DayNotice");
  });

  it('satisfies UI hygiene gates and Topee copyright header on StudentCreateView', () => {
    const expectedHeader =
      '<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->';

    expect(createSource.startsWith(expectedHeader)).toBe(true);
    expect(createSource).toContain('usePageHeaderStore()');
    expect(createSource).toContain('bg-slate-50');
    expect(createSource).not.toContain('DreamBottomSheet');
    expect(createSource).not.toContain('<style');
    expect(createSource).not.toContain('<select');
    expect(createSource).not.toContain('text-slate-400');
    expect(createSource).not.toContain('fixed inset-0');
  });
});
