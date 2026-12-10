/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  EntityStateLogMapper,
  LearningProgressMapper,
  StudentProfileMapper,
  type AttendanceActorContext,
  type HandoffNoteItem,
  type LearningProgressTargetType,
  type TeacherNotesPort,
  type TimeslotRecord,
} from '@topeetop/dream-core';

export interface TeacherNotesAdapterDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  learningProgressMapper?: LearningProgressMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  classMapper?: ClassMapper;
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
  private readonly classMapper: ClassMapper;

  constructor(deps: TeacherNotesAdapterDeps = {}) {
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.learningProgressMapper = deps.learningProgressMapper ?? new LearningProgressMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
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

  async applyHandoffNotes(
    params: {
      items: HandoffNoteItem[];
      actor: AttendanceActorContext;
    },
    client: PoolClient
  ): Promise<{ applied: number; skippedTargetKeys: string[] }> {
    const { items, actor } = params;
    const skippedTargetKeys: string[] = [];
    let applied = 0;

    for (const item of items) {
      const hasProcess = hasNoteValue(item.processNote);
      const hasStudent = hasNoteValue(item.studentNote);
      const hasMeaningfulNote =
        item.targetType === 'CLASS' ? hasProcess : hasProcess || hasStudent;
      if (!hasMeaningfulNote) {
        continue;
      }

      if (item.targetType === 'CLASS') {
        const cls = await this.classMapper.findByIdForUpdate(item.targetKey, client);
        if (!cls || cls.status !== 'ACTIVE') {
          skippedTargetKeys.push(item.targetKey);
          await this.entityStateLogMapper.append(
            {
              entityType: 'GROUP_CLASS',
              entityId: item.targetKey,
              fromStatus: cls ? cls.status : 'NOT_FOUND',
              toStatus: cls ? cls.status : 'NOT_FOUND',
              actorAccountId: actor.accountId,
              reason: 'HANDOFF_NOTE_SKIPPED',
              contextJson: { skipReason: this.resolveSkipReason(cls ? cls.status : null) },
            },
            client
          );
          continue;
        }

        let processNoteUpdated = false;
        let learningProgressId: string | null = null;

        if (hasProcess) {
          const updatedBinding = await this.updateUniqueProcessNote(
            'CLASS',
            item.targetKey,
            item.processNote!,
            actor,
            client
          );
          processNoteUpdated = updatedBinding.processNoteUpdated;
          learningProgressId = updatedBinding.learningProgressId;
        }

        await this.entityStateLogMapper.append(
          {
            entityType: 'GROUP_CLASS',
            entityId: item.targetKey,
            fromStatus: cls.status,
            toStatus: cls.status,
            actorAccountId: actor.accountId,
            reason: 'HANDOFF_NOTE_UPDATED',
            contextJson: {
              processNoteUpdated,
              studentNoteUpdated: false,
              learningProgressId,
            },
          },
          client
        );
        applied += 1;
        continue;
      }

      const student = await this.studentProfileMapper.findByIdForUpdate(item.targetKey, client);
      if (!student || student.status === 'ARCHIVED') {
        skippedTargetKeys.push(item.targetKey);
        await this.entityStateLogMapper.append(
          {
            entityType: 'STUDENT_PROFILE',
            entityId: item.targetKey,
            fromStatus: student ? student.status : 'NOT_FOUND',
            toStatus: student ? student.status : 'NOT_FOUND',
            actorAccountId: actor.accountId,
            reason: 'HANDOFF_NOTE_SKIPPED',
            contextJson: { skipReason: this.resolveSkipReason(student ? student.status : null) },
          },
          client
        );
        continue;
      }

      let studentNoteUpdated = false;
      let processNoteUpdated = false;
      let learningProgressId: string | null = null;

      if (hasStudent && student.studentNote !== item.studentNote) {
        const updated = await this.studentProfileMapper.updateNoteOptimistic(
          item.targetKey,
          item.studentNote!,
          student.noteVersion,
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

      if (hasProcess) {
        const updatedBinding = await this.updateUniqueProcessNote(
          'STUDENT',
          item.targetKey,
          item.processNote!,
          actor,
          client
        );
        processNoteUpdated = updatedBinding.processNoteUpdated;
        learningProgressId = updatedBinding.learningProgressId;
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'STUDENT_PROFILE',
          entityId: item.targetKey,
          fromStatus: student.status,
          toStatus: student.status,
          actorAccountId: actor.accountId,
          reason: 'HANDOFF_NOTE_UPDATED',
          contextJson: {
            processNoteUpdated,
            studentNoteUpdated,
            learningProgressId,
          },
        },
        client
      );
      applied += 1;
    }

    return { applied, skippedTargetKeys };
  }

  /**
   * Maps a skipped target's stored status to a stable skip reason for the audit log.
   */
  private resolveSkipReason(status: string | null): 'ARCHIVED' | 'DISSOLVED' | 'NOT_FOUND' {
    if (!status) {
      return 'NOT_FOUND';
    }
    if (status === 'ARCHIVED') {
      return 'ARCHIVED';
    }
    if (status === 'DISSOLVED_EARLY') {
      return 'DISSOLVED';
    }
    return 'NOT_FOUND';
  }

  /**
   * Updates the process note only when the target has exactly one ACTIVE courseware binding.
   * Zero or multiple bindings are ambiguous and are skipped without blocking other writes.
   */
  private async updateUniqueProcessNote(
    targetType: LearningProgressTargetType,
    targetId: string,
    processNote: string,
    actor: AttendanceActorContext,
    client: PoolClient
  ): Promise<{ processNoteUpdated: boolean; learningProgressId: string | null }> {
    const activeBindings = await this.learningProgressMapper.listActiveByTarget(
      targetType,
      targetId,
      client
    );

    if (activeBindings.length !== 1) {
      return { processNoteUpdated: false, learningProgressId: null };
    }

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
      current.currentLevelId,
      processNote,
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

    return { processNoteUpdated: true, learningProgressId: current.id };
  }
}
