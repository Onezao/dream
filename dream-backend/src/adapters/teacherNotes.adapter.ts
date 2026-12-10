/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import {
  EntityStateLogMapper,
  LearningProgressMapper,
  StudentProfileMapper,
  type AttendanceActorContext,
  type LearningProgressTargetType,
  type TeacherNotesPort,
  type TimeslotRecord,
} from '@topeetop/dream-core';

export interface TeacherNotesAdapterDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  learningProgressMapper?: LearningProgressMapper;
  entityStateLogMapper?: EntityStateLogMapper;
}

function hasNoteValue(note: string | undefined): note is string {
  return typeof note === 'string' && note.trim().length > 0;
}

/**
 * Infrastructure adapter persisting post-lesson student/process notes with
 * optimistic locking and an entity-state audit trail. Zero SQL.
 */
export class TeacherNotesAdapter implements TeacherNotesPort {
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;

  constructor(deps: TeacherNotesAdapterDeps = {}) {
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.learningProgressMapper = deps.learningProgressMapper ?? new LearningProgressMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
  }

  async updatePostLessonNotes(
    params: {
      timeslot: TimeslotRecord;
      studentNote?: string;
      processNote?: string;
      coursewareLevelId?: string;
      actor: AttendanceActorContext;
    },
    client: PoolClient
  ): Promise<void> {
    const { timeslot, actor } = params;
    const isGroup = timeslot.slotKind === 'GROUP';
    const targetType: LearningProgressTargetType = isGroup ? 'CLASS' : 'STUDENT';
    const targetId = isGroup
      ? timeslot.classId
      : timeslot.actualStudentProfileId ?? timeslot.studentProfileId ?? null;

    let studentNoteUpdated = false;
    let processNoteUpdated = false;
    let learningProgressId: string | null = null;

    if (!isGroup && hasNoteValue(params.studentNote) && targetId) {
      const current = await this.studentProfileMapper.findByIdForUpdate(targetId, client);
      if (!current) {
        throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
      }

      if (current.studentNote !== params.studentNote) {
        const updated = await this.studentProfileMapper.updateNoteOptimistic(
          targetId,
          params.studentNote,
          current.noteVersion,
          client
        );
        if (!updated) {
          throw new ApiError(
            'Student note was modified concurrently',
            409,
            'STALE_DATA_CONFLICT'
          );
        }
        studentNoteUpdated = true;
      }
    }

    if (hasNoteValue(params.processNote) && targetId) {
      const activeBindings = await this.learningProgressMapper.listActiveByTarget(
        targetType,
        targetId,
        client
      );

      if (activeBindings.length === 1) {
        const current = await this.learningProgressMapper.findByIdForUpdate(
          activeBindings[0].id,
          client
        );
        if (!current) {
          throw new ApiError(
            'Learning progress was modified concurrently',
            409,
            'STALE_DATA_CONFLICT'
          );
        }

        const updated = await this.learningProgressMapper.updateProgressOptimistic(
          current.id,
          params.coursewareLevelId ?? current.currentLevelId,
          params.processNote,
          current.version,
          {
            lastUpdatedByAccountId: actor.accountId,
            lastUpdatedByRole: actor.role,
            lastUpdatedAt: new Date(),
          },
          client
        );
        if (!updated) {
          throw new ApiError(
            'Learning progress was modified concurrently',
            409,
            'STALE_DATA_CONFLICT'
          );
        }
        learningProgressId = current.id;
        processNoteUpdated = true;
      }
      // Zero or multiple active bindings are ambiguous: skip process note without
      // blocking the student note update or the audit log below.
    }

    await this.entityStateLogMapper.append(
      {
        entityType: 'TIMESLOT',
        entityId: timeslot.id,
        fromStatus: timeslot.status,
        toStatus: timeslot.status,
        actorAccountId: actor.accountId,
        reason: 'POST_LESSON_NOTES_UPDATED',
        contextJson: {
          studentNoteUpdated,
          processNoteUpdated,
          learningProgressId,
        },
      },
      client
    );
  }
}
