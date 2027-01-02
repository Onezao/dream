/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

const readSrc = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../../src', relPath), 'utf8');

describe('F6 Courseware Dedicated Pages (UI-T2 Stage 4B)', () => {
  const routerSource = readSrc('router/index.ts');
  const librarySource = readSrc('views/courseware/CoursewareLibraryView.vue');
  const formSource = readSrc('views/courseware/CoursewareFormView.vue');
  const levelsSource = readSrc('views/courseware/CoursewareLevelsView.vue');
  const i18nSource = readSrc('i18n/index.ts');

  describe('Router registration & ordering', () => {
    it('registers /admin/coursewares/new before /:id/edit and /:id/levels with admin guard and backTo', () => {
      const idxCreate = routerSource.indexOf("path: '/admin/coursewares/new'");
      const idxEdit = routerSource.indexOf("path: '/admin/coursewares/:id/edit'");
      const idxLevels = routerSource.indexOf("path: '/admin/coursewares/:id/levels'");

      expect(idxCreate).toBeGreaterThan(-1);
      expect(idxEdit).toBeGreaterThan(idxCreate);
      expect(idxLevels).toBeGreaterThan(idxCreate);

      const slice = routerSource.slice(idxCreate, idxLevels + 400);
      expect(slice).toContain("name: 'admin-courseware-create'");
      expect(slice).toContain("name: 'admin-courseware-edit'");
      expect(slice).toContain("name: 'admin-courseware-levels'");
      expect(slice).toContain("() => import('../views/courseware/CoursewareFormView.vue')");
      expect(slice).toContain("() => import('../views/courseware/CoursewareLevelsView.vue')");

      const allowedMatches = slice.match(/allowedRoles: \['admin'\]/g) ?? [];
      expect(allowedMatches).toHaveLength(3);

      const backToMatches = slice.match(/backTo: '\/admin\/coursewares'/g) ?? [];
      expect(backToMatches).toHaveLength(3);
    });
  });

  describe('CoursewareLibraryView drawer removal & navigation', () => {
    it('removes heavy DreamBottomSheet drawers and redundant form state', () => {
      expect(librarySource).not.toContain('DreamBottomSheet');
      expect(librarySource).not.toContain('showCoursewareModal');
      expect(librarySource).not.toContain('showLevelsDrawer');
      expect(librarySource).not.toContain('openLevelsDrawer');
      expect(librarySource).not.toContain('submitCourseware');
      expect(librarySource).not.toContain('submitLevel');
      expect(librarySource).not.toContain('handleCoverUpload');
      expect(librarySource).not.toContain('handleSampleUpload');
    });

    it('routes create, edit, and levels actions to dedicated pages and keeps lightweight confirm modal', () => {
      expect(librarySource).toContain("router.push('/admin/coursewares/new')");
      expect(librarySource).toContain('router.push(`/admin/coursewares/${item.id}/edit`)');
      expect(librarySource).toContain('router.push(`/admin/coursewares/${item.id}/levels`)');
      expect(librarySource).toContain('DreamModal');
      expect(librarySource).toContain('promptToggleStatus');
      expect(librarySource).toContain('promptDeleteCourseware');
    });
  });

  describe('CoursewareFormView (F6A)', () => {
    it('uses grouped white card layout with bg-slate-50, 16px inputs, and sticky bottom CTA', () => {
      expect(formSource).toContain('bg-slate-50');
      expect(formSource).toContain('rounded-2xl border border-slate-200/80 bg-white p-4');
      expect(formSource).toContain('text-[16px]');
      expect(formSource).toContain('fixed inset-x-0 bottom-0');
      expect(formSource).not.toMatch(/<style[\s>]/i);
      expect(formSource).not.toContain('<select');
      expect(formSource).not.toContain('fixed inset-0');
    });

    it('wires useUnsavedChangesGuard with resetBaseline, markClean, and DreamModal', () => {
      expect(formSource).toContain('useUnsavedChangesGuard');
      expect(formSource).toContain('resetBaseline()');
      expect(formSource).toContain('markClean()');
      expect(formSource).toContain('showLeaveModal');
      expect(formSource).toContain('cancelLeave');
      expect(formSource).toContain('confirmLeave');
    });

    it('hydrates edit mode via getCoursewareById and handles 403/404 with DreamEntityErrorState', () => {
      expect(formSource).toContain('getCoursewareById(editingCoursewareId.value)');
      expect(formSource).toContain('DreamEntityErrorState');
      expect(formSource).toContain("if (status === 403) return 'forbidden'");
      expect(formSource).toContain("if (status === 404) return 'not_found'");
      expect(formSource).toContain("const fallbackListPath = '/admin/coursewares'");
    });

    it('replaces history to /levels on create and navigates back on edit after markClean()', () => {
      expect(formSource).toContain('const created = await createCourseware(payload);');
      expect(formSource).toContain('await router.replace(`/admin/coursewares/${created.id}/levels`);');
      expect(formSource).toContain('await updateCourseware(editingCoursewareId.value, payload);');
      expect(formSource).toContain('navigateBackOrList();');
      expect(formSource).toContain('router.back();');
    });
  });

  describe('CoursewareLevelsView (F6B)', () => {
    it('renders summary card with edit shortcut, inline level form, and level list with actions', () => {
      expect(levelsSource).toContain('getCoursewareById(coursewareId.value)');
      expect(levelsSource).toContain('listCoursewareLevels(coursewareId.value, false)');
      expect(levelsSource).toContain('data-testid="courseware-levels-edit-btn"');
      expect(levelsSource).toContain('router.push(`/admin/coursewares/${courseware.value.id}/edit`)');
      expect(levelsSource).toContain('createCoursewareLevel');
      expect(levelsSource).toContain('updateCoursewareLevel');
      expect(levelsSource).toContain('deleteCoursewareLevel');
      expect(levelsSource).toContain('uploadCoursewareImageAsset');
      expect(levelsSource).toContain('await refreshLevels();');
      expect(levelsSource).not.toMatch(/<style[\s>]/i);
      expect(levelsSource).not.toContain('<select');
      expect(levelsSource).not.toContain('fixed inset-0');
    });

    it('guards delete and disable actions with centered DreamModal confirmation', () => {
      expect(levelsSource).toContain('promptDeleteLevel');
      expect(levelsSource).toContain('promptToggleLevelStatus');
      expect(levelsSource).toContain("mode: 'saveDisableLevel'");
      expect(levelsSource).toContain('DreamModal');
      expect(levelsSource).toContain('courseware.confirmDeleteLevelTitle');
      expect(levelsSource).toContain('courseware.confirmToggleLevelTitle');
    });

    it('renders DreamEntityErrorState on 403/404 returning to /admin/coursewares', () => {
      expect(levelsSource).toContain('DreamEntityErrorState');
      expect(levelsSource).toContain("if (status === 403) return 'forbidden'");
      expect(levelsSource).toContain("if (status === 404) return 'not_found'");
      expect(levelsSource).toContain("const fallbackListPath = '/admin/coursewares'");
    });
  });

  describe('i18n keys', () => {
    it('defines new courseware form & levels keys in both locales', () => {
      expect(i18nSource).toContain("sectionBasicInfo: '中英文名称与简介'");
      expect(i18nSource).toContain("sectionBasicInfo: 'Names & Introductions'");
      expect(i18nSource).toContain("confirmToggleLevelTitle: '确认变更级别状态'");
      expect(i18nSource).toContain("confirmToggleLevelTitle: 'Confirm Level Status Change'");
    });
  });
});
