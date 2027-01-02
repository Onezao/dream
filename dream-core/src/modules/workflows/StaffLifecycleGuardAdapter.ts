/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { SubstitutionTicketMapper } from '../../db/SubstitutionTicketMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TeacherSalaryItemMapper } from '../../db/TeacherSalaryItemMapper.js';
import { TeacherSalaryReportMapper } from '../../db/TeacherSalaryReportMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { TimeSlotClock } from '../scheduling/scheduling.types.js';
import type { StaffLifecycleGuardPort } from '../teacher/teacher.types.js';

export interface StaffLifecycleGuardAdapterDeps {
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  courseOrderMapper?: CourseOrderMapper;
  classMapper?: ClassMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  teacherSalaryReportMapper?: TeacherSalaryReportMapper;
  teacherSalaryItemMapper?: TeacherSalaryItemMapper;
}

/**
 * Real `StaffLifecycleGuardPort` adapter wired to the M1/M2/M3 single-table mappers so
 * teacher and monitor resignation no longer fail-close on
 * `FailClosedStaffLifecycleGuardStub`.
 *
 * Teacher resignation defense lines (all evaluated as of `resignationDate ?? todayUtc8`):
 * 1. Scheduled 1v1 TEMP lesson on/after D (original or current teacher).
 * 2. Scheduled 1v1 FIXED lesson on/after D, or a RENEWAL_HOLD occupancy on/after D.
 * 3. ACTIVE group class with an UNSCHEDULED or on/after-D SCHEDULED GROUP timeslot.
 * 4. ASSIGNED substitution ticket where the teacher is the substitute.
 *
 * Monitor resignation defense lines:
 * 1. Financial settlement: blocking timeslots, PENDING_CONFIRM orders held by the monitor,
 *    or renewal holds funded by one of those orders.
 * 2. Academic handover: a non-RESIGNED teacher still under the monitor, an ACTIVE class,
 *    or an UNBOUND trial student still owned by the monitor.
 *
 * Missing teacher/monitor records return `false` (the batch already loaded the record; the
 * interactive service validates existence before invoking the guard).
 */
export class StaffLifecycleGuardAdapter implements StaffLifecycleGuardPort {
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly classMapper: ClassMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly teacherSalaryReportMapper: TeacherSalaryReportMapper;
  private readonly teacherSalaryItemMapper: TeacherSalaryItemMapper;

  constructor(deps: StaffLifecycleGuardAdapterDeps = {}) {
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(deps.db);
    this.teacherSalaryReportMapper =
      deps.teacherSalaryReportMapper ?? new TeacherSalaryReportMapper(deps.db);
    this.teacherSalaryItemMapper =
      deps.teacherSalaryItemMapper ?? new TeacherSalaryItemMapper(deps.db);
  }

  isReady(): boolean {
    return true;
  }

  async hasBlockingAssetsForTeacherResign(
    teacherId: string,
    client?: PoolClient,
    effectiveResignationDate?: string
  ): Promise<boolean> {
    const teacher = await this.teacherProfileMapper.findById(teacherId, client);
    if (!teacher) {
      return false;
    }

    const fromDate =
      effectiveResignationDate ??
      teacher.resignationDate ??
      TimeSlotClock.getTodayDateUtc8(new Date());

    const [hasTempLesson, hasFixedLesson, holdCount, assignedSubstitutionCount] =
      await Promise.all([
        this.timeslotMapper.hasScheduledTeacherLessonFromDate(
          teacherId,
          'TEMP',
          fromDate,
          client
        ),
        this.timeslotMapper.hasScheduledTeacherLessonFromDate(
          teacherId,
          'FIXED',
          fromDate,
          client
        ),
        this.occupancyMapper.countHoldsByTeacher(teacherId, fromDate, client),
        this.substitutionTicketMapper.countAssignedByTeacher(teacherId, fromDate, client),
      ]);

    if (hasTempLesson || hasFixedLesson || holdCount > 0 || assignedSubstitutionCount > 0) {
      return true;
    }

    const activeClassCount = await this.classMapper.countActiveByTeacher(teacherId, client);
    if (activeClassCount === 0) {
      return false;
    }

    const activeClasses = await this.classMapper.listByFilter(
      { teacherProfileId: teacherId, status: 'ACTIVE' },
      client
    );
    for (const groupClass of activeClasses) {
      const hasUnfinishedSchedule = await this.timeslotMapper.hasBlockingGroupTsByClass(
        groupClass.id,
        fromDate,
        client
      );
      if (hasUnfinishedSchedule) {
        return true;
      }
    }

    return false;
  }

  async hasBlockingAssetsForMonitorResign(
    monitorId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const monitor = await this.monitorProfileMapper.findById(monitorId, client);
    if (!monitor) {
      return false;
    }

    const accountId = monitor.accountId;

    const [
      hasBlockingTimeslots,
      pendingOrderCount,
      hasRenewalHolds,
      teachers,
      activeClassCount,
      trialStudents,
    ] = await Promise.all([
      this.timeslotMapper.hasBlockingTimeslotsForMonitorResign(accountId, client),
      this.courseOrderMapper.countPendingByHolder(accountId, client),
      this.occupancyMapper.hasHoldsByHolderAccount(accountId, client),
      this.teacherProfileMapper.findByMonitorProfileId(monitorId, client),
      this.classMapper.countActiveByMonitor(monitorId, client),
      this.studentProfileMapper.listTrialByMonitor(monitorId, client),
    ]);

    if (hasBlockingTimeslots || pendingOrderCount > 0 || hasRenewalHolds) {
      return true;
    }

    if (teachers.some((teacher) => teacher.status !== 'RESIGNED')) {
      return true;
    }

    if (activeClassCount > 0) {
      return true;
    }

    return trialStudents.some((student) => student.status === 'UNBOUND');
  }

  async hasAnyBusinessRecordsForTeacherDelete(
    teacherId: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (await this.timeslotMapper.existsAnyByTeacherId(teacherId, client)) {
      return true;
    }
    if (await this.classMapper.existsAnyByTeacherId(teacherId, client)) {
      return true;
    }
    if (await this.substitutionTicketMapper.existsAnyByTeacherId(teacherId, client)) {
      return true;
    }
    if (await this.occupancyMapper.existsAnyByTeacherId(teacherId, client)) {
      return true;
    }
    if (await this.teacherSalaryReportMapper.existsAnyByTeacherId(teacherId, client)) {
      return true;
    }
    if (await this.teacherSalaryItemMapper.existsAnyByTeacherId(teacherId, client)) {
      return true;
    }

    return false;
  }
}
