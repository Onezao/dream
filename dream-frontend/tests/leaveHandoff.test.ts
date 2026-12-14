/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import {
  buildHandoffNotePayload,
  filterHandoffTargetsBySlots,
  handoffDraftKey,
  mergeConfirmMatchedWords,
  upsertHandoffDraft,
  type HandoffDraft,
} from '../src/utils/leaveHandoff';
import type { TeacherLeaveHandoffTarget } from '../src/api/attendance';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

describe('teacher leave handoff drafts', () => {
  it('keeps trimmed notes and preserves the target type and key', () => {
    const drafts: HandoffDraft[] = [
      {
        targetType: 'STUDENT',
        targetKey: 'stu-1',
        processNote: '  Finished unit 3  ',
        studentNote: '  Needs spelling review  ',
      },
    ];

    expect(buildHandoffNotePayload(drafts)).toEqual([
      {
        targetType: 'STUDENT',
        targetKey: 'stu-1',
        processNote: 'Finished unit 3',
        studentNote: 'Needs spelling review',
      },
    ]);
  });

  it('drops drafts and individual notes that are empty or whitespace-only', () => {
    const drafts: HandoffDraft[] = [
      {
        targetType: 'STUDENT',
        targetKey: 'stu-1',
        processNote: '   ',
        studentNote: '',
      },
      {
        targetType: 'STUDENT',
        targetKey: 'stu-2',
        processNote: '',
        studentNote: 'Only student note',
      },
    ];

    expect(buildHandoffNotePayload(drafts)).toEqual([
      {
        targetType: 'STUDENT',
        targetKey: 'stu-2',
        studentNote: 'Only student note',
      },
    ]);
  });

  it('discards student notes for CLASS targets', () => {
    const drafts: HandoffDraft[] = [
      {
        targetType: 'CLASS',
        targetKey: 'class-1',
        processNote: ' Covered page 12 ',
        studentNote: 'Should be ignored',
      },
    ];

    expect(buildHandoffNotePayload(drafts)).toEqual([
      {
        targetType: 'CLASS',
        targetKey: 'class-1',
        processNote: 'Covered page 12',
      },
    ]);
  });

  it('drops CLASS targets that only carry a student note', () => {
    const drafts: HandoffDraft[] = [
      {
        targetType: 'CLASS',
        targetKey: 'class-1',
        processNote: ' ',
        studentNote: 'Should be ignored',
      },
    ];

    expect(buildHandoffNotePayload(drafts)).toEqual([]);
  });

  it('returns an empty array when every draft is empty', () => {
    expect(
      buildHandoffNotePayload([
        { targetType: 'STUDENT', targetKey: 'a', processNote: '', studentNote: '' },
        { targetType: 'CLASS', targetKey: 'b', processNote: '  ', studentNote: '' },
      ])
    ).toEqual([]);
  });

  it('attaches confirmed privacy words to CLASS handoff items only', () => {
    const drafts: HandoffDraft[] = [
      {
        targetType: 'CLASS',
        targetKey: 'class-1',
        processNote: 'Covered Leo worksheet',
        studentNote: '',
        confirmMatchedWords: ['Leo', '  ', 'Mia'],
      },
      {
        targetType: 'STUDENT',
        targetKey: 'stu-1',
        processNote: 'Leo needs review',
        studentNote: '',
        confirmMatchedWords: ['Leo'],
      },
    ];

    expect(buildHandoffNotePayload(drafts)).toEqual([
      {
        targetType: 'CLASS',
        targetKey: 'class-1',
        processNote: 'Covered Leo worksheet',
        confirmMatchedWords: ['Leo', 'Mia'],
      },
      {
        targetType: 'STUDENT',
        targetKey: 'stu-1',
        processNote: 'Leo needs review',
      },
    ]);
  });

  it('omits confirmMatchedWords when the CLASS draft has no confirmed words', () => {
    expect(
      buildHandoffNotePayload([
        {
          targetType: 'CLASS',
          targetKey: 'class-1',
          processNote: 'Covered page 12',
          studentNote: '',
          confirmMatchedWords: ['  '],
        },
      ])
    ).toEqual([
      {
        targetType: 'CLASS',
        targetKey: 'class-1',
        processNote: 'Covered page 12',
      },
    ]);
  });

  it('merges confirmed privacy words across retries without duplicates', () => {
    expect(mergeConfirmMatchedWords(['Leo'], ['Mia', 'Leo'])).toEqual(['Leo', 'Mia']);
    expect(mergeConfirmMatchedWords([], ['Leo'])).toEqual(['Leo']);
  });

  it('builds stable draft keys and upserts without dropping siblings', () => {
    expect(handoffDraftKey('STUDENT', 'stu-1')).toBe('STUDENT:stu-1');
    expect(handoffDraftKey('CLASS', 'class-1')).toBe('CLASS:class-1');

    const first = upsertHandoffDraft({}, 'STUDENT:stu-1', { processNote: 'A' });
    const second = upsertHandoffDraft(first, 'CLASS:class-1', { processNote: 'B' });
    const merged = upsertHandoffDraft(second, 'STUDENT:stu-1', { studentNote: 'C' });

    expect(merged).toEqual({
      'STUDENT:stu-1': { processNote: 'A', studentNote: 'C' },
      'CLASS:class-1': { processNote: 'B', studentNote: '' },
    });
  });
});

describe('handoff target slot filtering', () => {
  const targets: TeacherLeaveHandoffTarget[] = [
    {
      targetType: 'STUDENT',
      targetId: 'stu-1',
      displayName: 'Alice',
      slotStarts: ['09:00', '09:30'],
    },
    {
      targetType: 'CLASS',
      targetId: 'class-1',
      displayName: 'Lions',
      slotStarts: ['10:00'],
    },
  ];

  it('keeps only targets whose slots intersect the submitted slots', () => {
    expect(filterHandoffTargetsBySlots(targets, ['09:30'])).toEqual([targets[0]]);
    expect(filterHandoffTargetsBySlots(targets, ['10:00', '11:00'])).toEqual([targets[1]]);
    expect(filterHandoffTargetsBySlots(targets, ['08:00'])).toEqual([]);
  });

  it('returns no targets when no slots were submitted', () => {
    expect(filterHandoffTargetsBySlots(targets, [])).toEqual([]);
  });

  it('keeps a multi-slot target intact when any one of its slots is submitted', () => {
    const [multiSlot] = filterHandoffTargetsBySlots(targets, ['09:00']);
    expect(multiSlot).toBe(targets[0]);
    expect(multiSlot.slotStarts).toEqual(['09:00', '09:30']);
  });
});

describe('grouped teacher leave handoff UI', () => {
  const drawerSource = readSource('src/components/calendar/M3bActionDrawerContent.vue');
  const textareaSource = readSource('src/components/ui/DreamFormTextarea.vue');
  const apiSource = readSource('src/api/attendance.ts');

  it('loads handoff context when the teacher leave panel opens', () => {
    expect(drawerSource).toContain('getTeacherLeaveHandoffContext');
    expect(drawerSource).toContain('handoffTargets');
    expect(drawerSource).toContain('handoffDrafts');
    expect(drawerSource).toContain('handoffLoading');
    expect(drawerSource).toContain('handoffError');
    expect(drawerSource).toContain("panel !== 'TEACHER_LEAVE'");
    expect(drawerSource).not.toContain('<style');
    expect(drawerSource).not.toContain('fixed inset-0');
  });

  it('uses grouped textareas and the shared payload builder instead of global note inputs', () => {
    expect(drawerSource).toContain('DreamFormTextarea');
    expect(drawerSource).toContain('buildHandoffNotePayload');
    expect(drawerSource).toContain('filterHandoffTargetsBySlots');
    expect(drawerSource).toContain('visibleHandoffTargets');
    expect(drawerSource).toContain('v-for="target in visibleHandoffTargets"');
    expect(drawerSource).toContain('visibleHandoffTargets.value.map');
    expect(drawerSource).toContain(":maxlength=\"3000\"");
    expect(drawerSource).not.toContain('const handoffProcessNote = ref');
    expect(drawerSource).not.toContain('const handoffStudentNote = ref');
    expect(drawerSource).not.toContain('v-model="handoffProcessNote"');
    expect(drawerSource).not.toContain('v-model="handoffStudentNote"');
  });

  it('renders the student note only for STUDENT targets, collapsed by default', () => {
    expect(drawerSource).toContain("v-if=\"target.targetType === 'STUDENT'\"");
    expect(drawerSource).toContain('handoffStudentNoteOpen');
    expect(drawerSource).toContain('toggleStudentNote(targetDraftKey(target))');
    expect(drawerSource).toContain('getHandoffDraft(targetDraftKey(target)).studentNote');
  });

  it('sends targetType, targetKey and notes through the API client', () => {
    expect(apiSource).toContain("targetType: 'STUDENT' | 'CLASS'");
    expect(apiSource).toContain('TeacherLeaveHandoffTarget');
    expect(apiSource).toContain('confirmMatchedWords?: string[]');
    expect(apiSource).toContain('/api/dream/v1/attendance/teacher-leave/handoff-context');
    expect(apiSource).toContain('sp.set(\'teacherId\'');
    expect(apiSource).toContain('sp.set(\'lessonDate\'');
  });

  it('handles class handoff privacy confirmation and retries with matched words', () => {
    expect(drawerSource).toContain('extractPrivacyConfirmWords');
    expect(drawerSource).toContain('handoffPrivacyConfirmVisible');
    expect(drawerSource).toContain('handoffPrivacyMatchedWords');
    expect(drawerSource).toContain('mergeConfirmMatchedWords');
    expect(drawerSource).toContain('handleHandoffPrivacyConfirm');
    expect(drawerSource).toContain('submitTeacherLeaveRequest');
    expect(drawerSource).toContain('confirmMatchedWords: confirmWords');
    expect(drawerSource).toContain("t('m3b.drawer.handoffClassPrivacyHint')");
    expect(drawerSource).toContain('v-model:visible="handoffPrivacyConfirmVisible"');
  });

  it('exposes a multiline textarea with a 3000 default limit and live counter', () => {
    expect(textareaSource).toContain('<textarea');
    expect(textareaSource).toContain('rows?: number');
    expect(textareaSource).toContain('maxlength?: number');
    expect(textareaSource).toContain('maxlength: 3000');
    expect(textareaSource).toContain('showCount: true');
    expect(textareaSource).toContain('{{ modelValue.length }} / {{ maxlength }}');
    expect(textareaSource).not.toContain('<style');
  });
});

describe('teacher leave handoff i18n', () => {
  it('defines the handoff copy in Chinese', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('m3b.drawer.handoffTitle')).toBe('请假交接备注');
    expect(i18n.global.t('m3b.drawer.handoffHint')).toBe('请尽量填写英文，便于老师看懂');
    expect(i18n.global.t('m3b.drawer.handoffStudentNoteExpand')).toBe('+ 补充学生备注');
    expect(i18n.global.t('m3b.drawer.handoffStudentNoteCollapse')).toBe('收起学生备注');
    expect(i18n.global.t('m3b.drawer.handoffTargetSlots', { slots: '10:00, 10:30' })).toBe(
      '受影响时段：10:00, 10:30'
    );
    expect(i18n.global.t('m3b.drawer.handoffLoadFailed')).toBe(
      '交接信息加载失败，仍可直接提交请假'
    );
    expect(i18n.global.t('m3b.drawer.handoffClassPrivacyHint')).toContain('家长只读可见');
    expect(i18n.global.t('m3b.drawer.handoffPrivacyConfirmTitle')).toBe('他生隐私词确认');
    expect(
      i18n.global.t('m3b.drawer.handoffPrivacyConfirmDesc', { words: 'Leo' })
    ).toContain('Leo');
    expect(i18n.global.t('m3b.drawer.handoffPrivacyConfirmBtn')).toBe('确认无误并提交');
  });

  it('defines the handoff copy in English', () => {
    setLocale('en-US');
    expect(i18n.global.t('m3b.drawer.handoffTitle')).toBe('Handoff Notes');
    expect(i18n.global.t('m3b.drawer.handoffHint')).toBe('Please write in English when possible.');
    expect(i18n.global.t('m3b.drawer.handoffStudentNoteExpand')).toBe('+ Student Note');
    expect(i18n.global.t('m3b.drawer.handoffStudentNoteCollapse')).toBe('Hide Student Note');
    expect(i18n.global.t('m3b.drawer.handoffTargetSlots', { slots: '10:00, 10:30' })).toBe(
      'Affected slots: 10:00, 10:30'
    );
    expect(i18n.global.t('m3b.drawer.handoffLoadFailed')).toBe(
      'Failed to load handoff info; you can still submit the leave.'
    );
    expect(i18n.global.t('m3b.drawer.handoffClassPrivacyHint')).toContain('read-only');
    expect(i18n.global.t('m3b.drawer.handoffPrivacyConfirmTitle')).toBe('Privacy Confirmation');
    expect(
      i18n.global.t('m3b.drawer.handoffPrivacyConfirmDesc', { words: 'Leo' })
    ).toContain('Leo');
    expect(i18n.global.t('m3b.drawer.handoffPrivacyConfirmBtn')).toBe('Confirm & Submit');
  });
});
