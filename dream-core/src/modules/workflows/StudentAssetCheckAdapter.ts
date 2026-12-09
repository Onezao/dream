/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import { AttendanceAnomalyMapper } from '../../db/AttendanceAnomalyMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { TimeSlotClock } from '../scheduling/scheduling.types.js';
import type {
  StudentAssetCheckPort,
  StudentBlockingAssetCounts,
} from '../student/student.types.js';

export interface StudentAssetCheckAdapterDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  courseOrderMapper?: CourseOrderMapper;
  anomalyMapper?: AttendanceAnomalyMapper;
}

/**
 * Real `StudentAssetCheckPort` adapter wired to the M2/M3/M5 single-table mappers so
 * trial-student expiry and student archive/delete no longer fail-close on
 * `FailClosedStudentAssetCheckStub`.
 *
 * Field-to-SQL mapping (per PRD m1a "5 项清零" ruling):
 * - `activeOrders`: `dream.course_orders` where `status = 'PENDING_CONFIRM'`.
 * - `scheduledLessons`: `dream.timeslots` where `status = 'SCHEDULED'` and
 *   `lesson_date >= todayUtc8`.
 * - `pendingRefunds`: `dream.timeslots` where `status = 'UNSCHEDULED'` plus
 *   `dream.teacher_slot_occupancies` where `occupancy_kind = 'RENEWAL_HOLD'` and
 *   `lesson_date >= todayUtc8` (sum of both).
 * - `activeGroupMemberships`: always `0` — PRD m1a §4.6.1 states group-class membership
 *   binds no online asset and does not block archiving; memberships are removed by
 *   `StudentArchivePropagationPort`.
 * - `unsettledSettlements`: `dream.attendance_anomalies` where `status = 'ACTIVE'`.
 *
 * `hasAnyHistory` ORs the total (any status, including CANCELLED) timeslot and course-order
 * counts, implementing the "0 历史 TS 且 0 购课单" delete precondition.
 */
export class StudentAssetCheckAdapter implements StudentAssetCheckPort {
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly anomalyMapper: AttendanceAnomalyMapper;

  constructor(deps: StudentAssetCheckAdapterDeps = {}) {
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.anomalyMapper = deps.anomalyMapper ?? new AttendanceAnomalyMapper(deps.db);
  }

  isReady(): boolean {
    return true;
  }

  async getBlockingAssetCounts(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<StudentBlockingAssetCounts> {
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date());

    const [activeOrders, scheduledLessons, unscheduledSlots, renewalHolds, unsettledSettlements] =
      await Promise.all([
        this.courseOrderMapper.countPendingByStudent(studentProfileId, client),
        this.timeslotMapper.countScheduledFromDateByStudent(
          studentProfileId,
          todayUtc8,
          client
        ),
        this.timeslotMapper.countUnscheduledByStudent(studentProfileId, client),
        this.occupancyMapper.countActiveHoldsByStudent(studentProfileId, todayUtc8, client),
        this.anomalyMapper.countActiveByStudent(studentProfileId, client),
      ]);

    return {
      activeOrders,
      scheduledLessons,
      pendingRefunds: unscheduledSlots + renewalHolds,
      activeGroupMemberships: 0,
      unsettledSettlements,
    };
  }

  async hasAnyHistory(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const [timeslotCount, orderCount] = await Promise.all([
      this.timeslotMapper.countTotalByStudent(studentProfileId, client),
      this.courseOrderMapper.countTotalByStudent(studentProfileId, client),
    ]);
    return timeslotCount > 0 || orderCount > 0;
  }
}
