/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { type ExpandedSlot30m, TimeSlotClock } from './scheduling.types.js';

export type StudentOverlap =
  | { type: '1V1'; timeslotId: string; teacherId: string | null }
  | { type: 'HOLD'; teacherId: string | null }
  | { type: 'GROUP'; classId: string; teacherId: string | null };

export interface GroupConflictWarning {
  studentProfileId: string;
  type: '1V1' | 'HOLD';
  teacherId: string | null;
  lessonDate?: string;
  slotStartAt?: string;
}

export interface StudentScheduleConflictCheckerDeps {
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  classStudentMapper?: ClassStudentMapper;
}

/**
 * Shared student scheduling conflict checks used by M3D scheduling, candidate search,
 * and M2A renewal HOLD swaps.
 */
export class StudentScheduleConflictChecker {
  private readonly timeslotMapper: TimeslotMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly classStudentMapper: ClassStudentMapper;

  constructor(deps: StudentScheduleConflictCheckerDeps = {}) {
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper();
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper();
  }

  /**
   * Finds the first blocking overlap for a single student: scheduled 1v1, another
   * order's active renewal HOLD, or a bound group class lesson.
   */
  async findOverlap(
    studentId: string,
    checkKeys: Array<{ lessonDate: string; slotStartAt: string }>,
    minDate: string,
    maxDate: string,
    client?: PoolClient
  ): Promise<StudentOverlap | null> {
    const conflicts = await this.timeslotMapper.findStudent1v1Conflicts(
      studentId,
      checkKeys,
      client
    );
    if (conflicts.length > 0) {
      const first = conflicts[0];
      return {
        type: '1V1',
        timeslotId: first.id,
        teacherId: first.currentTeacherId ?? first.originalTeacherId ?? null,
      };
    }

    const holds = await this.occupancyMapper.findStudentHoldConflicts(
      studentId,
      checkKeys,
      client
    );
    if (holds.length > 0) {
      return { type: 'HOLD', teacherId: holds[0].teacherId };
    }

    const activeClassIds = await this.classStudentMapper.listActiveClassIdsByStudent(
      studentId,
      client
    );
    if (activeClassIds.length > 0) {
      const reqSet = new Set(checkKeys.map((k) => `${k.lessonDate}|${k.slotStartAt}`));
      const groupLessons = await this.timeslotMapper.findGroupLessonsByClassIdsInRange(
        activeClassIds,
        minDate,
        maxDate,
        client
      );
      for (const g of groupLessons) {
        if (!g.lessonDate || !g.slotStartAt) {
          continue;
        }
        const firstKey = `${g.lessonDate}|${g.slotStartAt}`;
        const secondHm = TimeSlotClock.slotIndexToHm(TimeSlotClock.hmToSlotIndex(g.slotStartAt) + 1);
        const secondKey = `${g.lessonDate}|${secondHm}`;
        if (reqSet.has(firstKey) || reqSet.has(secondKey)) {
          return {
            type: 'GROUP',
            classId: g.classId ?? '',
            teacherId: g.currentTeacherId ?? g.originalTeacherId ?? null,
          };
        }
      }
    }

    return null;
  }

  /**
   * Collects 1v1 and HOLD overlaps as non-blocking warnings. Group-vs-group overlap
   * throws `SLOT_CONFLICT_DETECTED` because a student cannot attend two classes.
   */
  async collectGroupWarnings(
    studentIds: string[],
    expandedSlots: ExpandedSlot30m[],
    client: PoolClient
  ): Promise<GroupConflictWarning[]> {
    if (expandedSlots.length === 0 || studentIds.length === 0) {
      return [];
    }
    const checkKeys = expandedSlots.map((s) => ({
      lessonDate: s.lessonDate,
      slotStartAt: s.slotStartAt,
    }));
    const minDate = expandedSlots.reduce(
      (min, s) => (s.lessonDate < min ? s.lessonDate : min),
      expandedSlots[0].lessonDate
    );
    const maxDate = expandedSlots.reduce(
      (max, s) => (s.lessonDate > max ? s.lessonDate : max),
      expandedSlots[0].lessonDate
    );
    const warnings: GroupConflictWarning[] = [];

    for (const sid of studentIds) {
      // Group-vs-group overlap must still block the whole batch.
      const activeClassIds = await this.classStudentMapper.listActiveClassIdsByStudent(
        sid,
        client
      );
      if (activeClassIds.length > 0) {
        const reqSet = new Set(checkKeys.map((k) => `${k.lessonDate}|${k.slotStartAt}`));
        const groupLessons = await this.timeslotMapper.findGroupLessonsByClassIdsInRange(
          activeClassIds,
          minDate,
          maxDate,
          client
        );
        for (const g of groupLessons) {
          if (!g.lessonDate || !g.slotStartAt) {
            continue;
          }
          const firstKey = `${g.lessonDate}|${g.slotStartAt}`;
          const secondHm = TimeSlotClock.slotIndexToHm(
            TimeSlotClock.hmToSlotIndex(g.slotStartAt) + 1
          );
          const secondKey = `${g.lessonDate}|${secondHm}`;
          if (reqSet.has(firstKey) || reqSet.has(secondKey)) {
            throw new ApiError(
              'Student has an overlapping group class lesson in the requested slot',
              409,
              'SLOT_CONFLICT_DETECTED'
            );
          }
        }
      }

      // 1v1 overlap: allowed with a SCHEDULE_CONFLICT warning.
      const conflicts = await this.timeslotMapper.findStudent1v1Conflicts(
        sid,
        checkKeys,
        client
      );
      if (conflicts.length > 0) {
        const first = conflicts[0];
        warnings.push({
          studentProfileId: sid,
          type: '1V1',
          teacherId: first.currentTeacherId ?? first.originalTeacherId ?? null,
          lessonDate: first.lessonDate ?? undefined,
          slotStartAt: first.slotStartAt ?? undefined,
        });
      }

      // HOLD overlap: allowed with a SCHEDULE_CONFLICT warning.
      const holds = await this.occupancyMapper.findStudentHoldConflicts(
        sid,
        checkKeys,
        client
      );
      if (holds.length > 0) {
        warnings.push({
          studentProfileId: sid,
          type: 'HOLD',
          teacherId: holds[0].teacherId,
          lessonDate: holds[0].lessonDate,
          slotStartAt: holds[0].slotStartAt,
        });
      }
    }

    return warnings;
  }

  /**
   * Blocks any student overlap for 1v1 scheduling: scheduled 1v1, active renewal HOLD,
   * or a bound group class lesson.
   */
  async assertNoOverlap(
    studentIds: string[],
    expandedSlots: ExpandedSlot30m[],
    client: PoolClient
  ): Promise<void> {
    if (expandedSlots.length === 0) {
      return;
    }
    const checkKeys = expandedSlots.map((s) => ({
      lessonDate: s.lessonDate,
      slotStartAt: s.slotStartAt,
    }));
    const minDate = expandedSlots.reduce(
      (min, s) => (s.lessonDate < min ? s.lessonDate : min),
      expandedSlots[0].lessonDate
    );
    const maxDate = expandedSlots.reduce(
      (max, s) => (s.lessonDate > max ? s.lessonDate : max),
      expandedSlots[0].lessonDate
    );

    for (const sid of studentIds) {
      const overlap = await this.findOverlap(sid, checkKeys, minDate, maxDate, client);
      if (overlap === null) {
        continue;
      }
      if (overlap.type === '1V1') {
        throw new ApiError(
          'Student already has a scheduled 1v1 lesson in the requested slot',
          409,
          'SLOT_CONFLICT_DETECTED'
        );
      }
      if (overlap.type === 'HOLD') {
        throw new ApiError(
          'Student has an active renewal hold in the requested slot',
          409,
          'SLOT_CONFLICT_DETECTED'
        );
      }
      throw new ApiError(
        'Student has an overlapping group class lesson in the requested slot',
        409,
        'SLOT_CONFLICT_DETECTED'
      );
    }
  }

  /**
   * Blocks group-vs-group overlap only; 1v1 and HOLD overlaps are allowed by M3D
   * arbitration and surface as warnings elsewhere.
   */
  async assertNoGroupOverlap(
    studentIds: string[],
    expandedSlots: ExpandedSlot30m[],
    client: PoolClient
  ): Promise<void> {
    await this.collectGroupWarnings(studentIds, expandedSlots, client);
  }
}
