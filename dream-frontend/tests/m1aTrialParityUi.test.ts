/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { setLocale } from '../src/i18n';
import { resolveApiErrorMessage } from '../src/utils/apiError';

const readSrc = (relPath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../src', relPath), 'utf-8');

describe('Trial student parity frontend contracts (Task 4)', () => {
  beforeEach(() => {
    setLocale('zh-CN');
  });

  describe('StudentDetailView.vue courseware parity & R2A owner gating', () => {
    const source = readSrc('views/students/StudentDetailView.vue');

    it('opens 1v1 courseware management for UNBOUND trial students', () => {
      expect(source).toContain('(isActive.value || isUnbound.value)');
      expect(source).toContain("props.role === 'admin' || props.role === 'monitor' || props.role === 'parent'");
    });

    it('gates high-risk lifecycle buttons with isTrialOwnerOrAdmin', () => {
      expect(source).toContain('const isTrialOwnerOrAdmin = computed(');
      expect(source).toContain('profile.trialOwnerMonitorId === currentMonitorProfileId.value');
      expect(source).toContain('() => isUnbound.value && isTrialOwnerOrAdmin.value');
      expect(source).toContain("if (isUnbound.value && props.role === 'monitor') return isTrialOwnerOrAdmin.value;");
      expect(source).toContain("if (props.role === 'monitor') return isUnbound.value && isTrialOwnerOrAdmin.value;");
      expect(source).toContain("if (reason === 'TRIAL_EXPIRED') {\n    return isTrialOwnerOrAdmin.value;");
    });

    it('keeps non-owner dynamic monitor profile editing open for UNBOUND', () => {
      expect(source).toContain("if (isUnbound.value) {\n    return props.role === 'monitor' || props.role === 'admin';");
    });
  });

  describe('StudentListView.vue R2A claim button gating', () => {
    const source = readSrc('views/students/StudentListView.vue');

    it('gates the email claim button by isTrialOwnerOrAdmin(student)', () => {
      expect(source).toContain('function isTrialOwnerOrAdmin(student: RoleScopedStudentDto): boolean');
      expect(source).toContain('student.trialOwnerMonitorId === currentMonitorProfileId.value');
      expect(source).toContain(
        'v-if="visibility.canClaimByEmail && student.status === \'UNBOUND\' && isTrialOwnerOrAdmin(student)"'
      );
    });
  });

  describe('ClassDetailView.vue UNBOUND candidate & member badges', () => {
    const source = readSrc('views/classes/ClassDetailView.vue');

    it('keeps >= 3 char candidate search and marks UNBOUND candidates and members', () => {
      expect(source).toContain('if (trimmed.length < 3)');
      expect(source).toContain('searchClassStudentCandidates(trimmed)');
      expect(source).toContain("item.status === 'UNBOUND'");
      expect(source).toContain("t('classes.trialPendingBadge')");
      expect(source).toContain("v-if=\"m.studentStatus === 'UNBOUND'\"");
      expect(source).toContain('class-member-trial-badge-');
    });
  });

  describe('OrderCreateView.vue, CalendarView.vue & RenewalOrderEditSheet.vue force-submit parity', () => {
    const ordersSource = readSrc('views/orders/OrderCreateView.vue');
    const calendarSource = readSrc('views/calendar/CalendarView.vue');
    const renewalSource = readSrc('components/orders/RenewalOrderEditSheet.vue');

    it('enables force-submit price override for UNBOUND trial students in OrderCreateView while keeping maxLessons clamp', () => {
      expect(ordersSource).not.toContain(":disabled=\"createKind === 'ONE_ON_ONE' && isTrialStudent\"");
      expect(ordersSource).not.toContain("createKind === 'ONE_ON_ONE' && !isTrialStudent && pointsDiff !== 0");
      expect(ordersSource).toContain("createKind === 'ONE_ON_ONE' && pointsDiff !== 0");
      expect(ordersSource).toContain('totalCreateLessons.value > trialOrderMaxLessons.value');
      expect(ordersSource).toContain("t('orders.trialRestrictionHint', { max: trialOrderMaxLessons })");
    });

    it('enables force-submit price override for UNBOUND trial students in CalendarView pre-schedule modal', () => {
      expect(calendarSource).not.toContain('preScheduleIsTrialStudent');
      expect(calendarSource).not.toContain('confirmTrialLockedHint');
      expect(calendarSource).toContain('receivedPoints: Number(preScheduleReceivedPoints.value)');
      expect(calendarSource).toContain('forceSubmit: preScheduleIsPriceMismatch.value');
    });

    it('enforces 1-200 char forceReason in RenewalOrderEditSheet with no UNBOUND block', () => {
      expect(renewalSource).toContain(':maxlength="200"');
      expect(renewalSource).toContain('form.forceReason.trim().length > 200');
      expect(renewalSource).not.toContain('UNBOUND');
    });
  });

  describe('TeacherNoteEditorSheet.vue parity', () => {
    const source = readSrc('components/workspace/TeacherNoteEditorSheet.vue');

    it('has no UNBOUND guard blocking add courseware or progress updates and never exposes remove', () => {
      expect(source).not.toContain('UNBOUND');
      expect(source).not.toContain("status !== 'ACTIVE'");
      expect(source).not.toContain('removeLearningProgress');
      expect(source).toContain('data-testid="teacher-progress-add-courseware-btn"');
    });
  });

  describe('i18n error codes & copy updates', () => {
    it('translates STUDENT_NOT_ACTIVE_FOR_CLASS in zh-CN and en-US', () => {
      setLocale('zh-CN');
      expect(resolveApiErrorMessage({ code: 'STUDENT_NOT_ACTIVE_FOR_CLASS' })).toBe(
        '仅在读或待认领试课学员可加入小班'
      );

      setLocale('en-US');
      expect(resolveApiErrorMessage({ code: 'STUDENT_NOT_ACTIVE_FOR_CLASS' })).toBe(
        'Only active or unbound trial students can be added to a group class'
      );
    });

    it('removes locked-price restriction text from orders.trialRestrictionHint', () => {
      const i18nSource = readSrc('i18n/index.ts');
      expect(i18nSource).not.toContain('且实收积分必须等于应收积分');
      expect(i18nSource).not.toContain('received must equal expected');
      expect(i18nSource).toContain("trialPendingBadge: '待认领'");
      expect(i18nSource).toContain("trialPendingBadge: 'Trial'");
    });
  });
});
