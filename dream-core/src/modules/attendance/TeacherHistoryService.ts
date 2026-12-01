/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import {
  type AttendanceActorContext,
  getNaturalMondayUtc8,
  type TeacherHistoryQueryInput,
  TeacherHistoryQuerySchema,
  type TeacherNotesPort,
  type UpdateTeacherHistoryNotesInput,
  UpdateTeacherHistoryNotesSchema,
} from './attendance.types.js';

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const UTC8_OFFSET_MS = 8 * MS_PER_HOUR;

export type TeachingFulfillmentType = 'NORMAL' | 'SUB_COVER' | 'SUBBED';

export interface TeachingHistoryCard {
  lessonDate: string;
  slotStartAt: string;
  slotEndAt: string;
  lessonStartAt: Date;
  lessonCount: number;
  timeslotIds: string[];
  slotKind: TimeslotRecord['slotKind'];
  actualStudentProfileId: string | null;
  classId: string | null;
  fulfillmentType: TeachingFulfillmentType;
  canEditNotes: boolean;
}

export interface TeachingHistoryResult {
  items: TeachingHistoryCard[];
  hasMore: boolean;
  totalGrouped: number;
  summaryStats: {
    normalCount: number;
    subCoverCount: number;
    subbedCount: number;
  };
}

export interface TeacherHistoryServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  teacherNotesPort?: TeacherNotesPort;
  now?: () => Date;
}

function parseUtc8DateRange(range: string, now: Date): { startAt: Date; endAt: Date } {
  const utc8Now = new Date(now.getTime() + UTC8_OFFSET_MS);
  const year = utc8Now.getUTCFullYear();
  const month = utc8Now.getUTCMonth();

  if (range === 'THIS_WEEK' || range === 'LAST_WEEK') {
    const thisMondayStr = getNaturalMondayUtc8(now);
    const [my, mm, md] = thisMondayStr.split('-').map(Number);
    const thisMondayUtcMs = Date.UTC(my, mm - 1, md, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    if (range === 'THIS_WEEK') {
      return {
        startAt: new Date(thisMondayUtcMs),
        endAt: new Date(thisMondayUtcMs + 7 * MS_PER_DAY),
      };
    }
    return {
      startAt: new Date(thisMondayUtcMs - 7 * MS_PER_DAY),
      endAt: new Date(thisMondayUtcMs),
    };
  }

  if (range === 'THIS_MONTH') {
    const startUtcMs = Date.UTC(year, month, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    const endUtcMs = Date.UTC(year, month + 1, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    return { startAt: new Date(startUtcMs), endAt: new Date(endUtcMs) };
  }

  if (range === 'LAST_MONTH') {
    const startUtcMs = Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    const endUtcMs = Date.UTC(year, month, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    return { startAt: new Date(startUtcMs), endAt: new Date(endUtcMs) };
  }

  const [y, m] = range.split('-').map(Number);
  const startUtcMs = Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
  const endUtcMs = Date.UTC(y, m, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
  return { startAt: new Date(startUtcMs), endAt: new Date(endUtcMs) };
}

function classifyFulfillmentType(
  ts: TimeslotRecord,
  teacherId: string
): TeachingFulfillmentType {
  if (ts.currentTeacherId === teacherId && ts.originalTeacherId !== teacherId) {
    return 'SUB_COVER';
  }
  if (ts.originalTeacherId === teacherId && ts.currentTeacherId !== teacherId) {
    return 'SUBBED';
  }
  return 'NORMAL';
}

/**
 * M3B service for teacher teaching history (consecutive-lesson grouping + 20-item pagination)
 * and post-lesson notes update with zero settlement side effects.
 */
export class TeacherHistoryService {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly teacherNotesPort?: TeacherNotesPort;
  private readonly now: () => Date;

  constructor(deps: TeacherHistoryServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.teacherNotesPort = deps.teacherNotesPort;
    this.now = deps.now ?? (() => new Date());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Lists past teaching history (`lesson_start_at < now`) grouped by consecutive 30-min slots.
   */
  async listTeachingHistory(
    rawQuery: TeacherHistoryQueryInput,
    actor: AttendanceActorContext
  ): Promise<TeachingHistoryResult> {
    if (actor.role !== 'TEACHER' || !actor.teacherProfileId) {
      throw new ApiError(
        'Only active teachers can view their teaching history',
        403,
        'FORBIDDEN'
      );
    }

    const query = TeacherHistoryQuerySchema.parse(rawQuery);
    const now = this.now();
    const { startAt, endAt } = parseUtc8DateRange(query.range, now);
    const teacherId = actor.teacherProfileId;

    const rawLessons = await this.timeslotMapper.findTeacherHistoryLessons({
      teacherId,
      now,
      startAt,
      endAt,
      studentProfileId: query.studentProfileId,
    });

    const summaryStats = {
      normalCount: 0,
      subCoverCount: 0,
      subbedCount: 0,
    };

    const filtered: Array<{ ts: TimeslotRecord; fulfillmentType: TeachingFulfillmentType }> = [];
    for (const ts of rawLessons) {
      if (!ts.lessonDate || !ts.slotStartAt || !ts.slotEndAt || !ts.lessonStartAt) {
        continue;
      }
      const fType = classifyFulfillmentType(ts, teacherId);
      if (fType === 'NORMAL' && ts.status === 'COMPLETED') summaryStats.normalCount += 1;
      if (fType === 'SUB_COVER' && ts.status === 'COMPLETED') summaryStats.subCoverCount += 1;
      if (fType === 'SUBBED') summaryStats.subbedCount += 1;

      if (query.fulfillmentType && fType !== query.fulfillmentType) {
        continue;
      }
      filtered.push({ ts, fulfillmentType: fType });
    }

    // Sort ascending to merge consecutive slots cleanly, then reverse to descending
    const asc = [...filtered].sort((a, b) => {
      const timeDiff = a.ts.lessonStartAt!.getTime() - b.ts.lessonStartAt!.getTime();
      return timeDiff !== 0 ? timeDiff : a.ts.id.localeCompare(b.ts.id);
    });

    const grouped: TeachingHistoryCard[] = [];
    for (const item of asc) {
      const { ts, fulfillmentType } = item;
      const targetKey =
        ts.slotKind === 'ONE_ON_ONE'
          ? `1V1:${ts.actualStudentProfileId ?? ''}`
          : `GRP:${ts.classId ?? ''}`;
      const canEdit =
        ts.currentTeacherId === teacherId &&
        ts.status === 'COMPLETED' &&
        fulfillmentType !== 'SUBBED';

      const prev = grouped[grouped.length - 1];
      const prevTargetKey = prev
        ? prev.slotKind === 'ONE_ON_ONE'
          ? `1V1:${prev.actualStudentProfileId ?? ''}`
          : `GRP:${prev.classId ?? ''}`
        : null;

      if (
        prev &&
        prev.lessonDate === ts.lessonDate &&
        prevTargetKey === targetKey &&
        prev.fulfillmentType === fulfillmentType &&
        prev.slotEndAt === ts.slotStartAt
      ) {
        prev.slotEndAt = ts.slotEndAt!;
        prev.lessonCount += 1;
        prev.timeslotIds.push(ts.id);
        prev.canEditNotes = prev.canEditNotes && canEdit;
      } else {
        grouped.push({
          lessonDate: ts.lessonDate!,
          slotStartAt: ts.slotStartAt!,
          slotEndAt: ts.slotEndAt!,
          lessonStartAt: ts.lessonStartAt!,
          lessonCount: 1,
          timeslotIds: [ts.id],
          slotKind: ts.slotKind,
          actualStudentProfileId: ts.actualStudentProfileId ?? null,
          classId: ts.classId,
          fulfillmentType,
          canEditNotes: canEdit,
        });
      }
    }

    grouped.reverse();

    const paged = grouped.slice(query.offset, query.offset + query.limit);
    return {
      items: paged,
      hasMore: query.offset + query.limit < grouped.length,
      totalGrouped: grouped.length,
      summaryStats,
    };
  }

  /**
   * Updates post-lesson notes for a COMPLETED timeslot taught by the actor.
   * Zero modifications to `dream.timeslots` settlement or status fields.
   */
  async updatePostLessonNotes(
    timeslotId: string,
    rawInput: UpdateTeacherHistoryNotesInput,
    actor: AttendanceActorContext
  ): Promise<{ timeslotId: string; updated: true }> {
    if (actor.role !== 'TEACHER' || !actor.teacherProfileId) {
      throw new ApiError('Only teachers can update post-lesson notes', 403, 'FORBIDDEN');
    }

    const input = UpdateTeacherHistoryNotesSchema.parse(rawInput);

    return this.runTx(async (client) => {
      const ts = await this.timeslotMapper.findByIdForUpdate(timeslotId, client);
      if (!ts) {
        throw new ApiError('Timeslot not found', 404, 'TIMESLOT_NOT_FOUND');
      }
      if (ts.currentTeacherId !== actor.teacherProfileId) {
        throw new ApiError(
          'Only the actual teaching teacher can update post-lesson notes',
          403,
          'FORBIDDEN'
        );
      }
      if (ts.status !== 'COMPLETED') {
        throw new ApiError(
          'Post-lesson notes can only be updated for COMPLETED lessons',
          409,
          'INVALID_TIMESLOT_STATE'
        );
      }

      if (this.teacherNotesPort) {
        await this.teacherNotesPort.updatePostLessonNotes(
          {
            timeslot: ts,
            studentNote: input.studentNote,
            processNote: input.processNote,
            coursewareLevelId: input.coursewareLevelId,
            actor,
          },
          client
        );
      }

      return { timeslotId: ts.id, updated: true };
    });
  }
}
