/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { AttendanceAnomalyMapper } from '../../db/AttendanceAnomalyMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { ClassLifecycleGuardPort } from '../classes/classes.types.js';

/** Maximum offending IDs embedded in guard error details. */
const OFFENDING_ID_LIMIT = 20;

export interface ClassLifecycleGuardAdapterDeps {
  db?: DatabaseService;
  courseOrderMapper?: CourseOrderMapper;
  timeslotMapper?: TimeslotMapper;
  teacherSlotOccupancyMapper?: TeacherSlotOccupancyMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
}

/**
 * Real `ClassLifecycleGuardPort` adapter wired to the M2/M3 mappers so M1C class archiving,
 * dissolution, and Phase 2 -> Phase 1 reconciliation do not rely on
 * `FailClosedClassLifecycleGuardStub`.
 *
 * `assertCanArchive` runs five aggregate checks (future scheduled lessons, unscheduled pool,
 * pending orders / G-HOLDs, started-unsettled lessons, in-flight anomaly refunds) and fails
 * closed: any mapper error propagates instead of being treated as "allowed".
 */
export class ClassLifecycleGuardAdapter implements ClassLifecycleGuardPort {
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly teacherSlotOccupancyMapper: TeacherSlotOccupancyMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;

  constructor(deps: ClassLifecycleGuardAdapterDeps = {}) {
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.teacherSlotOccupancyMapper =
      deps.teacherSlotOccupancyMapper ?? new TeacherSlotOccupancyMapper(deps.db);
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper(deps.db);
  }

  isReady(): boolean {
    return true;
  }

  async hasActiveScheduledLessons(classId: string, client?: PoolClient): Promise<boolean> {
    const scheduledCount = await this.timeslotMapper.countScheduledByClass(classId, client);
    return scheduledCount > 0;
  }

  async hasOrdersOrTimeslots(classId: string, client?: PoolClient): Promise<boolean> {
    const [orderCount, timeslotCount] = await Promise.all([
      this.courseOrderMapper.countEffectiveByClass(classId, client),
      this.timeslotMapper.countTotalByClass(classId, client),
    ]);
    return orderCount > 0 || timeslotCount > 0;
  }

  /**
   * Archive guard: all five asset classes must be clear before an ACTIVE class may be archived.
   * Each check is an aggregate query and throws a dedicated 409 with structured details.
   */
  async assertCanArchive(classId: string, client?: PoolClient): Promise<void> {
    const [
      futureScheduledCount,
      scheduledWithNullStartCount,
      unscheduledCount,
      pendingOrderCount,
      activeHoldCount,
      startedUnsettledCount,
      inflightRefundCount,
    ] = await Promise.all([
      this.timeslotMapper.countFutureScheduledByClass(classId, client),
      this.timeslotMapper.countScheduledWithNullStartByClass(classId, client),
      this.timeslotMapper.countUnscheduledByClass(classId, client),
      this.courseOrderMapper.countPendingGroupByClass(classId, client),
      this.teacherSlotOccupancyMapper.countActiveRenewalHoldsByClass(classId, client),
      this.timeslotMapper.countStartedUnsettledByClass(classId, client),
      this.attendanceAnomalyMapper.countActiveRefundAnomaliesByClass(classId, client),
    ]);

    if (futureScheduledCount > 0) {
      throw new ApiError(
        'Cannot archive class while future scheduled lessons remain',
        409,
        'CLASS_ARCHIVE_HAS_SCHEDULED_LESSONS',
        {
          scheduledLessonCount: futureScheduledCount,
          timeslotIds: await this.timeslotMapper.listFutureScheduledIdsByClass(
            classId,
            OFFENDING_ID_LIMIT,
            client
          ),
        }
      );
    }

    if (scheduledWithNullStartCount > 0) {
      throw new ApiError(
        'Cannot archive class while scheduled lessons without a start time remain',
        409,
        'CLASS_ARCHIVE_HAS_SCHEDULED_LESSONS',
        {
          scheduledLessonCount: scheduledWithNullStartCount,
          timeslotIds: await this.timeslotMapper.listScheduledWithNullStartIdsByClass(
            classId,
            OFFENDING_ID_LIMIT,
            client
          ),
        }
      );
    }

    if (unscheduledCount > 0) {
      throw new ApiError(
        'Cannot archive class while unscheduled pool lessons remain',
        409,
        'CLASS_ARCHIVE_HAS_UNSCHEDULED_LESSONS',
        {
          unscheduledLessonCount: unscheduledCount,
          timeslotIds: await this.timeslotMapper.listUnscheduledIdsByClass(
            classId,
            OFFENDING_ID_LIMIT,
            client
          ),
        }
      );
    }

    if (pendingOrderCount > 0 || activeHoldCount > 0) {
      throw new ApiError(
        'Cannot archive class while pending orders or renewal holds remain',
        409,
        'CLASS_ARCHIVE_HAS_PENDING_ORDERS',
        {
          pendingOrderCount,
          activeHoldCount,
        }
      );
    }

    if (startedUnsettledCount > 0) {
      throw new ApiError(
        'Cannot archive class while started lessons remain unsettled',
        409,
        'CLASS_ARCHIVE_HAS_UNSETTLED_LESSONS',
        {
          unsettledLessonCount: startedUnsettledCount,
          timeslotIds: await this.timeslotMapper.listStartedScheduledIdsByClass(
            classId,
            OFFENDING_ID_LIMIT,
            client
          ),
        }
      );
    }

    if (inflightRefundCount > 0) {
      throw new ApiError(
        'Cannot archive class while in-flight anomaly refunds remain',
        409,
        'CLASS_ARCHIVE_HAS_INFLIGHT_REFUNDS',
        {
          inflightRefundCount,
          timeslotIds: await this.attendanceAnomalyMapper.listActiveRefundTimeslotIdsByClass(
            classId,
            OFFENDING_ID_LIMIT,
            client
          ),
        }
      );
    }
  }

  async assertCanArchiveOrDissolve(classId: string, client?: PoolClient): Promise<void> {
    const hasActive = await this.hasActiveScheduledLessons(classId, client);
    if (hasActive) {
      throw new ApiError(
        'Cannot archive or dissolve class while scheduled lessons remain',
        409,
        'CLASS_HAS_ACTIVE_LESSONS'
      );
    }
  }
}
