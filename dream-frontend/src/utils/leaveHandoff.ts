/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { HandoffNoteItem, TeacherLeaveHandoffTarget } from '../api/attendance';

export type HandoffTargetType = 'STUDENT' | 'CLASS';

/**
 * Keeps only targets that have at least one lesson slot among the submitted slots.
 * An empty submitted slot list yields no targets.
 */
export function filterHandoffTargetsBySlots(
  targets: TeacherLeaveHandoffTarget[],
  slotStartAts: string[]
): TeacherLeaveHandoffTarget[] {
  if (slotStartAts.length === 0) {
    return [];
  }
  const slotSet = new Set(slotStartAts);
  return targets.filter((target) => target.slotStarts.some((slot) => slotSet.has(slot)));
}

export interface HandoffDraft {
  targetType: HandoffTargetType;
  targetKey: string;
  processNote: string;
  studentNote: string;
  confirmMatchedWords?: string[];
}

export interface HandoffDraftContent {
  processNote: string;
  studentNote: string;
}

/**
 * Builds the stable draft-map key for a handoff target.
 */
export function handoffDraftKey(targetType: HandoffTargetType, targetId: string): string {
  return `${targetType}:${targetId}`;
}

/**
 * Merges a patch into the draft map without dropping sibling targets.
 */
export function upsertHandoffDraft(
  drafts: Record<string, HandoffDraftContent>,
  key: string,
  patch: Partial<HandoffDraftContent>
): Record<string, HandoffDraftContent> {
  const current = drafts[key];
  return {
    ...drafts,
    [key]: {
      processNote: patch.processNote ?? current?.processNote ?? '',
      studentNote: patch.studentNote ?? current?.studentNote ?? '',
    },
  };
}

/**
 * Merges already-confirmed words with newly matched privacy words without duplicates.
 */
export function mergeConfirmMatchedWords(
  alreadyConfirmed: string[],
  newlyMatched: string[]
): string[] {
  return Array.from(new Set([...alreadyConfirmed, ...newlyMatched]));
}

/**
 * Converts local drafts into API handoff items:
 * - trims every note and drops empty notes;
 * - drops student notes for CLASS targets;
 * - attaches confirmed privacy words to CLASS targets when provided;
 * - drops drafts with no meaningful content.
 */
export function buildHandoffNotePayload(drafts: HandoffDraft[]): HandoffNoteItem[] {
  const items: HandoffNoteItem[] = [];

  for (const draft of drafts) {
    const processNote = draft.processNote.trim();
    const studentNote = draft.targetType === 'STUDENT' ? draft.studentNote.trim() : '';

    if (!processNote && !studentNote) {
      continue;
    }

    const item: HandoffNoteItem = {
      targetType: draft.targetType,
      targetKey: draft.targetKey,
    };
    if (processNote) {
      item.processNote = processNote;
    }
    if (studentNote) {
      item.studentNote = studentNote;
    }
    if (draft.targetType === 'CLASS') {
      const confirmMatchedWords = (draft.confirmMatchedWords ?? []).filter(
        (word) => word.trim().length > 0
      );
      if (confirmMatchedWords.length > 0) {
        item.confirmMatchedWords = confirmMatchedWords;
      }
    }
    items.push(item);
  }

  return items;
}
