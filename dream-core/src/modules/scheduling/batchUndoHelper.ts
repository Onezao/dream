/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  ScheduleBatchMode,
  ScheduleBatchSlotSnapshot,
  ScheduleBatchTaskRecord,
} from '../../db/ScheduleBatchTaskMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';

export const UNDOABLE_BATCH_MODES = new Set<ScheduleBatchMode>([
  'TEMP_1V1',
  'FIXED_4W',
  'GROUP_4W',
  'GROUP_MAKEUP',
]);

export const BATCH_UNDO_OWNER_WINDOW_MS = 24 * 3_600_000;
export const BATCH_UNDO_CROSS_GROUP_WINDOW_MS = 15 * 60_000;
export const BATCH_UNDO_UNDER_3H_MS = 3 * 3_600_000;

/**
 * Returns false for Mode-1 hybrid batches linked to a PRE_SCHEDULED order so
 * the 30-second instant undo toast/bar is suppressed.
 */
export function canInstantUndoBatch(batch: ScheduleBatchTaskRecord): boolean {
  return batch.preScheduledOrderId == null;
}

export type BatchUndoSkipReason =
  | 'NOT_SCHEDULED'
  | 'STARTED_OR_PAST'
  | 'ACTIVE_SUBSTITUTION'
  | 'TEACHER_CHANGED'
  | 'MISSING_SNAPSHOT'
  | 'MOVED'
  | 'STUDENT_CHANGED';

export interface EvaluatedBatchUndoSlots {
  undoable: TimeslotRecord[];
  skippedReasons: Array<{ timeslotId: string; reason: BatchUndoSkipReason }>;
  hasUnder3h: boolean;
}

/**
 * Evaluates all 5 drift guards against a batch's current timeslot rows.
 * Used identically by SchedulingEngineService.undoSchedulingBatch and
 * CalendarGridService.latestUndoableFixedBatch.
 */
export function evaluateBatchUndoSlots(params: {
  batch: ScheduleBatchTaskRecord;
  timeslots: TimeslotRecord[];
  activeSubTimeslotIds: Set<string>;
  nowMs: number;
}): EvaluatedBatchUndoSlots {
  const { batch, timeslots, activeSubTimeslotIds, nowMs } = params;
  const snapshotMap = new Map<string, ScheduleBatchSlotSnapshot>();
  for (const snap of batch.slotSnapshotsJson) {
    snapshotMap.set(snap.timeslotId, snap);
  }

  const isGroup = batch.batchMode === 'GROUP_4W' || batch.batchMode === 'GROUP_MAKEUP';
  const undoable: TimeslotRecord[] = [];
  const skippedReasons: Array<{ timeslotId: string; reason: BatchUndoSkipReason }> = [];
  let hasUnder3h = false;

  for (const ts of timeslots) {
    // Guard 1: must still be SCHEDULED
    if (ts.status !== 'SCHEDULED') {
      skippedReasons.push({ timeslotId: ts.id, reason: 'NOT_SCHEDULED' });
      continue;
    }

    // Guard 2: must not have started yet
    if (!ts.lessonStartAt || ts.lessonStartAt.getTime() <= nowMs) {
      skippedReasons.push({ timeslotId: ts.id, reason: 'STARTED_OR_PAST' });
      continue;
    }

    // Guard 3: no active substitution ticket and current teacher unchanged
    if (activeSubTimeslotIds.has(ts.id)) {
      skippedReasons.push({ timeslotId: ts.id, reason: 'ACTIVE_SUBSTITUTION' });
      continue;
    }
    if (ts.currentTeacherId !== ts.originalTeacherId) {
      skippedReasons.push({ timeslotId: ts.id, reason: 'TEACHER_CHANGED' });
      continue;
    }

    // Guard 4: matches original batch snapshot date & start time (not moved)
    const snap = snapshotMap.get(ts.id);
    if (!snap) {
      skippedReasons.push({ timeslotId: ts.id, reason: 'MISSING_SNAPSHOT' });
      continue;
    }
    if (ts.lessonDate !== snap.lessonDate || ts.slotStartAt !== snap.slotStartAt) {
      skippedReasons.push({ timeslotId: ts.id, reason: 'MOVED' });
      continue;
    }

    // Guard 5: for 1v1, actual attending student unchanged and no transfer note
    if (!isGroup) {
      const effectiveStudentId = ts.actualStudentProfileId ?? ts.studentProfileId;
      if (effectiveStudentId !== batch.studentProfileId || Boolean(ts.transferNote)) {
        skippedReasons.push({ timeslotId: ts.id, reason: 'STUDENT_CHANGED' });
        continue;
      }
    }

    if (ts.lessonStartAt.getTime() - nowMs < BATCH_UNDO_UNDER_3H_MS) {
      hasUnder3h = true;
    }
    undoable.push(ts);
  }

  return { undoable, skippedReasons, hasUnder3h };
}
