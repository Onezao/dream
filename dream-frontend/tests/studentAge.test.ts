/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { formatStudentAge } from '../src/utils/studentAge';
import { i18n } from '../src/i18n';

function makeTranslator(locale: 'zh-CN' | 'en-US') {
  return (key: string, params?: Record<string, unknown>): string => {
    i18n.global.locale.value = locale;
    return i18n.global.t(key, params ?? {});
  };
}

describe('formatStudentAge', () => {
  const tZh = makeTranslator('zh-CN');
  const tEn = makeTranslator('en-US');

  it('formats 0 as confidential/private in both locales', () => {
    expect(formatStudentAge(0, tZh)).toBe('保密');
    expect(formatStudentAge(0, tEn)).toBe('Private');
    expect(formatStudentAge(0, tZh, 'classes.studentAgeLabel')).toBe('保密');
    expect(formatStudentAge(0, tEn, 'classes.studentAgeLabel')).toBe('Private');
  });

  it('formats positive ages using the provided label key', () => {
    expect(formatStudentAge(8, tZh)).toBe('8 岁');
    expect(formatStudentAge(8, tEn)).toBe('8 yrs');
    expect(formatStudentAge(12, tZh, 'classes.studentAgeLabel')).toBe('12 岁');
    expect(formatStudentAge(12, tEn, 'classes.studentAgeLabel')).toBe('12 yrs');
  });

  it('handles null, undefined, and NaN cleanly', () => {
    expect(formatStudentAge(null, tZh)).toBe('');
    expect(formatStudentAge(undefined, tEn)).toBe('');
    expect(formatStudentAge(Number.NaN, tZh)).toBe('');
  });
});

describe('T6 i18n copy & parity', () => {
  const tZh = makeTranslator('zh-CN');
  const tEn = makeTranslator('en-US');

  it('updates drawer button labels to concise versions', () => {
    expect(tZh('m3b.drawer.teacherBatchLeave')).toBe('老师批量请假');
    expect(tEn('m3b.drawer.teacherBatchLeave')).toBe('Batch Leave');
    expect(tEn('m3b.drawer.leave1v1')).toBe('1v1 Leave');
    expect(tEn('m3b.drawer.sameTeacherMove')).toBe('Reschedule');
    expect(tEn('m3b.drawer.oneStepSub')).toBe('Sub / Leave');
  });

  it('updates selfClaimInherit5 without hidden-from-parent text', () => {
    const zh = tZh('students.selfClaimInherit5');
    const en = tEn('students.selfClaimInherit5');
    expect(zh).toBe('⑤ 学生备注（学习偏好与课堂注意事项同步保留）');
    expect(en).toBe('5. Student Note (learning preferences and classroom notes carried over)');
    expect(zh).not.toContain('对家长隐藏');
    expect(en.toLowerCase()).not.toContain('hidden from parent');
  });

  it('defines all new T6 confirmation & age keys in both locales', () => {
    const keys = [
      'students.agePrivate',
      'students.ageHintOptional',
      'students.selfClaimNicknamePlaceholder',
      'classes.confirmRemoveStudentTitle',
      'classes.confirmRemoveStudentDesc',
      'classes.confirmRemoveStudentBtn',
      'm3b.drawer.confirmUnscheduleTitle',
      'm3b.drawer.confirmUnscheduleDesc',
      'm3b.drawer.confirmUnscheduleBtn',
      'm5.confirmBatchReleaseTitle',
      'm5.confirmBatchReleaseDesc',
      'm5.confirmReleaseSingleTitle',
      'm5.confirmReleaseSingleDesc',
      'm5.confirmReleaseBtn',
      'profileMenu.confirmClearQrTitle',
      'profileMenu.confirmClearQrDesc',
      'profileMenu.confirmClearQrBtn',
      'calendar.step2.recentUndoModalTitle',
      'calendar.step2.recentUndoModalDesc',
      'calendar.step2.recentUndoConfirmBtn',
      'calendar.step2.recentUndoCancelBtn',
      'courseware.introMaxLengthError',
    ];
    for (const key of keys) {
      expect(tZh(key).trim().length).toBeGreaterThan(0);
      expect(tEn(key).trim().length).toBeGreaterThan(0);
    }
  });
});
