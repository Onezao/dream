/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '../..', relativePath), 'utf8');
}

describe('TeacherFormView (F2) & TeacherDirectoryView slimming contract', () => {
  const formSource = readSource('src/views/staff/TeacherFormView.vue');
  const dirSource = readSource('src/views/staff/TeacherDirectoryView.vue');
  const routerSource = readSource('src/router/index.ts');

  it('registers admin and monitor teacher form routes before /:teacherId/availability', () => {
    for (const prefix of ['admin', 'monitor']) {
      const listIdx = routerSource.indexOf(`path: '/${prefix}/teachers'`);
      const createIdx = routerSource.indexOf(`path: '/${prefix}/teachers/new'`);
      const editIdx = routerSource.indexOf(`path: '/${prefix}/teachers/:id/edit'`);
      const availIdx = routerSource.indexOf(`path: '/${prefix}/teachers/:teacherId/availability'`);
      expect(listIdx).toBeGreaterThan(-1);
      expect(createIdx).toBeGreaterThan(listIdx);
      expect(editIdx).toBeGreaterThan(createIdx);
      expect(availIdx).toBeGreaterThan(editIdx);
    }

    expect(routerSource).toContain("name: 'admin-teacher-create'");
    expect(routerSource).toContain("name: 'admin-teacher-edit'");
    expect(routerSource).toContain("name: 'monitor-teacher-create'");
    expect(routerSource).toContain("name: 'monitor-teacher-edit'");
    expect(routerSource).toContain("import('../views/staff/TeacherFormView.vue')");
  });

  it('slims TeacherDirectoryView by removing the heavy teacher form drawer while keeping lightweight modals', () => {
    expect(dirSource).not.toContain('showTeacherModal');
    expect(dirSource).not.toContain('teacherLookupResult');
    expect(dirSource).not.toContain('handleLookupTeacherEmail');
    expect(dirSource).not.toContain('galleryPhotosDraft');
    expect(dirSource).not.toContain('saveTeacher');
    expect(dirSource).not.toContain('teacher-lookup-error');

    expect(dirSource).toContain('router.push(`/${rolePrefix}/teachers/new`)');
    expect(dirSource).toContain('router.push(`/${rolePrefix}/teachers/${encodeURIComponent(teacher.id)}/edit`)');

    // Keeps lightweight pricing modal, resignation drawer, and image preview modal
    expect(dirSource).toContain('showPricingModal');
    expect(dirSource).toContain('showResignModal');
    expect(dirSource).toContain('<DreamImagePreviewModal');
  });

  it('preserves M1B-T5 email lookup clearing and inline error display in TeacherFormView', () => {
    const lookupSection = formSource.slice(
      formSource.indexOf('async function handleLookupTeacherEmail'),
      formSource.indexOf('function isPrimaryGalleryPhoto')
    );
    const requestIdx = lookupSection.indexOf('await lookupTeacherAccountByEmail(email)');
    const clearResultIdx = lookupSection.indexOf('teacherLookupResult.value = null;');
    const clearVerifiedIdx = lookupSection.indexOf("teacherVerifiedEmail.value = '';");
    expect(clearResultIdx).toBeGreaterThan(-1);
    expect(clearVerifiedIdx).toBeGreaterThan(clearResultIdx);
    expect(clearVerifiedIdx).toBeLessThan(requestIdx);
    expect(lookupSection).toContain("teacherLookupError.value = '';");
    expect(lookupSection).toContain('teacherLookupError.value = message;');
    expect(formSource).toContain('data-testid="teacher-lookup-error"');
  });

  it('wires useUnsavedChangesGuard with resetBaseline, markClean, and DreamModal leave confirmation', () => {
    expect(formSource).toContain('useUnsavedChangesGuard');
    expect(formSource).toContain('showLeaveModal');
    expect(formSource).toContain('confirmLeave');
    expect(formSource).toContain('cancelLeave');
    expect(formSource).toContain('galleryPhotoKeys: galleryPhotosDraft.value.map((item) => item.key)');

    const resetCount = (formSource.match(/resetBaseline\(\)/g) ?? []).length;
    expect(resetCount).toBeGreaterThanOrEqual(2);

    const saveSection = formSource.slice(
      formSource.indexOf('async function saveTeacher'),
      formSource.indexOf('watch(')
    );
    const markCleanIdx = saveSection.indexOf('markClean();');
    const navIdx = saveSection.indexOf('navigateBackToList();');
    expect(markCleanIdx).toBeGreaterThan(-1);
    expect(navIdx).toBeGreaterThan(markCleanIdx);
  });

  it('fetches teacher detail by role API and renders DreamEntityErrorState on 403/404/error', () => {
    expect(formSource).toContain('getAdminTeacherById(editingTeacherId.value)');
    expect(formSource).toContain('getMonitorTeacherById(editingTeacherId.value)');
    expect(formSource).toContain('<DreamEntityErrorState');
    expect(formSource).toContain("if (status === 403) return 'forbidden'");
    expect(formSource).toContain("if (status === 404) return 'not_found'");
    expect(formSource).toContain('@back="goBackToList"');
  });

  it('satisfies UI hygiene and fixed copyright header rules', () => {
    expect(formSource.startsWith('<!-- (c) 2024-2026 Topee (https://topee.top).')).toBe(true);
    expect(formSource).not.toContain('<style');
    expect(formSource).not.toContain('fixed inset-0');
    expect(formSource).not.toContain('<select');
    expect(formSource).toContain('bg-slate-50');
    expect(formSource).toContain('variant="form-section"');
  });
});
