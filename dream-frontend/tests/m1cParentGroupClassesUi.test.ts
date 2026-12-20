/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import * as authApi from '../src/api/auth';
import {
  getParentOpenClassContact,
  listParentOpenClasses,
} from '../src/api/parentOpenClasses';
import i18n, { setLocale } from '../src/i18n';
import { extractApiErrorCode } from '../src/utils/apiError';
import {
  copyTextToClipboard,
  formatOpenClassCoursewareLine,
  formatOpenClassScheduleLine,
  getActiveFormalChildrenFromContext,
  getClassEnrollmentSummary,
} from '../src/utils/parentOpenClasses';

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    request: jest.fn(),
  };
});

describe('M1C Parent Group Class Discovery & Contact Guidance UI', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setLocale('zh-CN');
  });

  describe('API client (parentOpenClasses.ts)', () => {
    it('calls GET /api/dream/v1/parent/open-classes and unwraps data', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValueOnce({
        data: {
          children: [{ id: 'stu000000001', nickname: 'AliceZ12' }],
          items: [
            {
              id: 'cls000000001',
              name: 'KET 冲刺班',
              shortName: 'KET-A',
              maxStudents: 4,
              remainingSeats: 2,
              teacherDisplayName: 'David Miller',
              scheduleSummaries: [{ weekday: 6, startTime: '10:00', endTime: '11:00' }],
              coursewares: [{ coursewareName: 'KET Sprint', levelName: 'Level B1' }],
              monitorDisplayName: 'Leo',
              hasMonitorWechatQr: true,
              enrolledChildIds: [],
            },
          ],
        },
      });

      const res = await listParentOpenClasses();
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/parent/open-classes');
      expect(res.children).toHaveLength(1);
      expect(res.items[0]?.shortName).toBe('KET-A');
    });

    it('calls GET /api/dream/v1/parent/open-classes/:id/contact and encodes classId', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock.mockResolvedValueOnce({
        data: {
          classId: 'cls 001',
          className: 'KET 冲刺班',
          shortName: 'KET-A',
          monitorProfileId: 'mon000000001',
          monitorDisplayName: 'Leo',
          hasMonitorWechatQr: true,
          monitorWechatQrKey: 'qr/mon/leo.webp',
        },
      });

      const contact = await getParentOpenClassContact('cls 001');
      expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/parent/open-classes/cls%20001/contact');
      expect(contact.monitorWechatQrKey).toBe('qr/mon/leo.webp');
    });

    it('preserves structured error codes for FORMAL_STUDENT_REQUIRED and CLASS_NO_LONGER_OPEN', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      const formalErr = Object.assign(new Error('Forbidden'), {
        response: { status: 403, data: { errorCode: 'FORMAL_STUDENT_REQUIRED' } },
      });
      reqMock.mockRejectedValueOnce(formalErr);
      let formalCode: string | undefined;
      try {
        await listParentOpenClasses();
      } catch (err: unknown) {
        formalCode = extractApiErrorCode(err);
      }
      expect(formalCode).toBe('FORMAL_STUDENT_REQUIRED');

      const staleErr = Object.assign(new Error('Conflict'), {
        response: { status: 409, data: { errorCode: 'CLASS_NO_LONGER_OPEN' } },
      });
      reqMock.mockRejectedValueOnce(staleErr);
      let staleCode: string | undefined;
      try {
        await getParentOpenClassContact('cls000000001');
      } catch (err: unknown) {
        staleCode = extractApiErrorCode(err);
      }
      expect(staleCode).toBe('CLASS_NO_LONGER_OPEN');
    });
  });

  describe('Pure helpers (utils/parentOpenClasses.ts)', () => {
    it('filters active formal children and accepts real /me/context entries without status', () => {
      expect(getActiveFormalChildrenFromContext(undefined)).toEqual([]);
      expect(
        getActiveFormalChildrenFromContext([
          { id: 'c1', nickname: 'Alice' },
          { id: 'c2', nickname: 'Bob', status: 'ACTIVE' },
          { id: 'c3', nickname: 'Trial', status: 'UNBOUND' },
          { id: 'c4', nickname: 'Old', status: 'ARCHIVED' },
        ])
      ).toEqual([
        { id: 'c1', nickname: 'Alice' },
        { id: 'c2', nickname: 'Bob', status: 'ACTIVE' },
      ]);
      expect(
        getActiveFormalChildrenFromContext([
          { id: 't1', nickname: 'TrialOnly', status: 'UNBOUND' },
          { id: 'a1', nickname: 'ArchivedOnly', status: 'ARCHIVED' },
        ])
      ).toEqual([]);
    });

    it('formats schedule and courseware summaries cleanly', () => {
      expect(
        formatOpenClassScheduleLine({ weekday: 6, startTime: '10:00', endTime: '11:00' }, '周六')
      ).toBe('周六 10:00-11:00');
      expect(
        formatOpenClassCoursewareLine({ coursewareName: 'KET Sprint', levelName: 'Level B1' })
      ).toBe('KET Sprint (Level B1)');
      expect(
        formatOpenClassCoursewareLine({ coursewareName: 'Oxford Phonics', levelName: null })
      ).toBe('Oxford Phonics');
    });

    it('computes partial and all enrolled states accurately', () => {
      const children = [
        { id: 'c1', nickname: 'Alice' },
        { id: 'c2', nickname: 'Bob' },
      ];
      const partial = getClassEnrollmentSummary({ enrolledChildIds: ['c1'] }, children);
      expect(partial.isAllEnrolled).toBe(false);
      expect(partial.isPartialEnrolled).toBe(true);
      expect(partial.enrolledNames).toEqual(['Alice']);
      expect(partial.unenrolledChildren).toEqual([{ id: 'c2', nickname: 'Bob' }]);

      const all = getClassEnrollmentSummary({ enrolledChildIds: ['c1', 'c2'] }, children);
      expect(all.isAllEnrolled).toBe(true);
      expect(all.isPartialEnrolled).toBe(false);
      expect(all.unenrolledChildren).toEqual([]);
    });

    it('copies inquiry text via navigator.clipboard.writeText when available', async () => {
      const writeText = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(global, 'navigator', {
        value: { clipboard: { writeText } },
        configurable: true,
        writable: true,
      });

      const ok = await copyTextToClipboard('Hello owner');
      expect(ok).toBe(true);
      expect(writeText).toHaveBeenCalledWith('Hello owner');
    });
  });

  describe('i18n contracts (zh-CN & en-US)', () => {
    it('renames home.quick.bookTemp and defines error and parentGroupClasses keys', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('home.quick.bookTemp')).toBe('约课大厅');
      expect(i18n.global.t('errors.FORMAL_STUDENT_REQUIRED')).toBeTruthy();
      expect(i18n.global.t('errors.CLASS_NO_LONGER_OPEN')).toBeTruthy();
      expect(i18n.global.t('parentGroupClasses.tab1v1')).toBe('1v1 选老师');
      expect(i18n.global.t('parentGroupClasses.tabGroup')).toBe('小班课');
      expect(i18n.global.t('parentGroupClasses.teacherTbd')).toBe('老师待定');
      expect(i18n.global.t('parentGroupClasses.scheduleTbd')).toBe('时间待定');
      expect(i18n.global.t('parentGroupClasses.coursewareTbd')).toBe('课件待定');
      expect(i18n.global.t('parentGroupClasses.tuitionOfflineNote')).toBe(
        '学费由小班主理人线下收取，请加微信咨询'
      );
      expect(i18n.global.t('parentGroupClasses.ownerMissingQrPrompt')).toBe(
        '主理人暂未完善微信，请联系您的班长'
      );
      expect(i18n.global.t('parentGroupClasses.copySuccessToast')).toBe(
        '已复制咨询话术，请前往微信粘贴发送'
      );

      setLocale('en-US');
      expect(i18n.global.t('home.quick.bookTemp')).toBe('Booking Hall');
      expect(i18n.global.t('errors.FORMAL_STUDENT_REQUIRED')).toBeTruthy();
      expect(i18n.global.t('errors.CLASS_NO_LONGER_OPEN')).toBeTruthy();
      expect(i18n.global.t('parentGroupClasses.teacherTbd')).toBe('Teacher TBD');
      expect(i18n.global.t('parentGroupClasses.scheduleTbd')).toBe('Schedule TBD');
      expect(i18n.global.t('parentGroupClasses.coursewareTbd')).toBe('Courseware TBD');
    });
  });

  describe('TeacherDirectoryView, ParentOpenClassesSection & ParentClassOwnerContactModal hygiene and contracts', () => {
    const teacherViewSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/views/staff/TeacherDirectoryView.vue'),
      'utf8'
    );
    const sectionSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/components/classes/ParentOpenClassesSection.vue'),
      'utf8'
    );
    const modalSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/components/classes/ParentClassOwnerContactModal.vue'),
      'utf8'
    );
    const apiSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/api/parentOpenClasses.ts'),
      'utf8'
    );
    const helperSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/utils/parentOpenClasses.ts'),
      'utf8'
    );

    it('includes copyright headers and obeys 100% Tailwind / zero raw overlay / zero any rules', () => {
      for (const src of [apiSrc, helperSrc]) {
        expect(src.startsWith('/** (c) 2024-2026 Topee')).toBe(true);
        expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b|<any>/);
      }

      for (const vueSrc of [sectionSrc, modalSrc]) {
        expect(vueSrc.startsWith('<!-- (c) 2024-2026 Topee')).toBe(true);
        expect(vueSrc).not.toContain('fixed inset-0');
        expect(vueSrc).not.toMatch(/<style[\s>]/i);
        expect(vueSrc).not.toMatch(/\sstyle="/);
        expect(vueSrc).not.toContain('text-slate-400');
        expect(vueSrc).not.toMatch(/:\s*any\b|\bas\s+any\b|<any>/);
        expect(vueSrc).not.toMatch(/text-\[(?:[0-9]|1[01])px\]/);
      }
    });

    it('fixes /parent/ viewMode bug BEFORE falling back to primaryRole and handles dual-role back nav', () => {
      const parentCheckIdx = teacherViewSrc.indexOf("if (route.path.startsWith('/parent/')) return 'parent';");
      const roleFallbackIdx = teacherViewSrc.indexOf('const role = authStore.primaryRole;');
      expect(parentCheckIdx).toBeGreaterThan(-1);
      expect(roleFallbackIdx).toBeGreaterThan(parentCheckIdx);

      expect(teacherViewSrc).toContain("role === 'admin' ? '/admin/home' : '/monitor/home'");
      expect(teacherViewSrc).toContain('showBack: false');
      expect(teacherViewSrc).toContain('canShowParentGroupTab');
      expect(teacherViewSrc).toContain('data-testid="parent-hall-segmented-switch"');
      expect(teacherViewSrc).toContain("t('errors.FORMAL_STUDENT_REQUIRED')");
      expect(teacherViewSrc).toContain('@formal-required="handleOpenClassesFormalRequired"');
    });

    it('wires ParentOpenClassesSection fallbacks, enrollment states, and 409 removal', () => {
      expect(sectionSrc).toContain('DreamCard');
      expect(sectionSrc).toContain('DreamButton');
      expect(sectionSrc).toContain("t('parentGroupClasses.disclaimer')");
      expect(sectionSrc).toContain("t('parentGroupClasses.teacherTbd')");
      expect(sectionSrc).toContain("t('parentGroupClasses.scheduleTbd')");
      expect(sectionSrc).toContain("t('parentGroupClasses.coursewareTbd')");
      expect(sectionSrc).toContain("t('parentGroupClasses.allEnrolledBadge')");
      expect(sectionSrc).toContain("t('parentGroupClasses.partialEnrolledBadge'");
      expect(sectionSrc).toContain("code === 'CLASS_NO_LONGER_OPEN'");
      expect(sectionSrc).toContain('items.value = items.value.filter((entry) => entry.id !== item.id)');
      expect(sectionSrc).toContain("code === 'FORMAL_STUDENT_REQUIRED'");
      expect(sectionSrc).toContain("emit('formal-required')");
    });

    it('wires ParentClassOwnerContactModal QR fetch, missing QR fallback, multi-child pills, and copy action', () => {
      expect(modalSrc).toContain('DreamBottomSheet');
      expect(modalSrc).toContain('DreamButton');
      expect(modalSrc).toContain("resourceType: 'monitor_wechat_qr'");
      expect(modalSrc).toContain('resourceId: contact.monitorProfileId');
      expect(modalSrc).toContain('key: contact.monitorWechatQrKey');
      expect(modalSrc).toContain('unenrolledChildren.length >= 2');
      expect(modalSrc).toContain('data-testid="contact-modal-missing-qr"');
      expect(modalSrc).toContain("t('parentGroupClasses.ownerMissingQrPrompt')");
      expect(modalSrc).toContain('copyTextToClipboard(inquiryText.value)');
      expect(modalSrc).toContain("t('parentGroupClasses.copySuccessToast')");
    });
  });
});
