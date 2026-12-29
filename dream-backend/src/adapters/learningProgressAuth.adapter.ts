/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  ClassStudentMapper,
  MonitorProfileMapper,
  StudentProfileMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  type LearningProgressActor,
  type LearningProgressAuthPort,
  type LearningProgressTargetType,
  type MonitorProfileRecord,
} from '@topeetop/dream-core';

export interface LearningProgressAuthAdapterDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  timeslotMapper?: TimeslotMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
}

/**
 * Real `LearningProgressAuthPort` enforcing M1E learning progress ownership.
 *
 * Ownership rules:
 * - STUDENT read: admin, the owning parent, trial-owning monitor, or the monitor/teacher
 *   linked through a current/historical non-cancelled 1v1 lesson or an active group class.
 * - STUDENT manage: admin, the parent of an ACTIVE student, trial-owning monitor,
 *   dynamically-associated monitor (1v1 dynamic access or non-cancelled 1v1 lesson), or
 *   the monitor of an active class the student belongs to (for ACTIVE or UNBOUND students).
 *   Teachers never manage/unbind bindings.
 * - STUDENT bind: manage permission, or a teacher on an ACTIVE or UNBOUND student holding
 *   an uncompleted SCHEDULED 1v1 lesson or a COMPLETED 1v1 lesson within the trailing 7 days
 *   (never via group class membership).
 * - STUDENT update: manage permission, or a teacher on an ACTIVE or UNBOUND student holding
 *   an uncompleted SCHEDULED 1v1 lesson, a COMPLETED 1v1 lesson within the trailing 7 days,
 *   or teaching the student's active group class.
 * - CLASS read: admin, the owning monitor, the primary teacher, a scheduled or former
 *   substitute teacher who taught the class, or the parent of an ACTIVE/archived-read-only
 *   class member.
 * - CLASS manage/bind: admin, the owning monitor only while the monitor profile is ACTIVE
 *   (HANDOVER_FROZEN/RESIGNED denied). Teachers never manage or bind class courseware.
 * - CLASS update: manage permission, or the primary/substitute teacher when the class has
 *   an uncompleted SCHEDULED lesson.
 *
 * Non-admin writes are always denied for terminal targets (archived/dissolved classes and
 * ARCHIVED students); the service maps that to `LEARNING_PROGRESS_READ_ONLY`.
 */
export class LearningProgressAuthAdapter implements LearningProgressAuthPort {
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;

  constructor(deps: LearningProgressAuthAdapterDeps = {}) {
    this.studentProfileMapper =
      deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
  }

  async assertCanReadProgress(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (actor.role === 'admin') {
      return true;
    }
    return targetType === 'STUDENT'
      ? this.canReadStudent(actor, targetId, client)
      : this.canReadClass(actor, targetId, client);
  }

  async assertCanManageBindings(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (actor.role === 'admin') {
      return true;
    }
    return targetType === 'STUDENT'
      ? this.canManageStudentBindings(actor, targetId, client)
      : this.canManageClassBindings(actor, targetId, client);
  }

  async assertCanBindCourseware(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (actor.role === 'admin') {
      return true;
    }
    if (targetType === 'CLASS') {
      return this.canManageClassBindings(actor, targetId, client);
    }
    if (targetType === 'STUDENT') {
      return this.canBindStudentCourseware(actor, targetId, client);
    }
    return false;
  }

  async assertCanUpdateProgress(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (actor.role === 'admin') {
      return true;
    }
    return targetType === 'STUDENT'
      ? this.canUpdateStudentProgress(actor, targetId, client)
      : this.canUpdateClassProgress(actor, targetId, client);
  }

  private async resolveMonitorProfile(
    actor: LearningProgressActor,
    client?: PoolClient
  ): Promise<MonitorProfileRecord | null> {
    if (actor.monitorProfileId) {
      return this.monitorProfileMapper.findById(actor.monitorProfileId, client);
    }
    return this.monitorProfileMapper.findByAccountId(actor.accountId, client);
  }

  private async resolveTeacherProfileId(
    actor: LearningProgressActor,
    client?: PoolClient
  ): Promise<string | null> {
    if (actor.teacherProfileId) {
      return actor.teacherProfileId;
    }
    const profile = await this.teacherProfileMapper.findByAccountId(actor.accountId, client);
    return profile?.id ?? null;
  }

  private async canReadStudent(
    actor: LearningProgressActor,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const student = await this.studentProfileMapper.findById(studentProfileId, client);
    if (!student) {
      return false;
    }

    if (actor.role === 'parent') {
      return student.accountId === actor.accountId;
    }

    if (actor.role === 'monitor') {
      const monitor = await this.resolveMonitorProfile(actor, client);
      if (!monitor || monitor.status === 'RESIGNED') {
        return false;
      }
      if (student.trialOwnerMonitorId === monitor.id) {
        return true;
      }
      if (
        await this.studentProfileMapper.hasMonitorDynamicAccess(
          monitor.id,
          monitor.accountId ?? actor.accountId,
          studentProfileId,
          client
        )
      ) {
        return true;
      }
      if (
        await this.timeslotMapper.hasNonCancelledLessonUnderMonitor(
          studentProfileId,
          monitor.id,
          client
        )
      ) {
        return true;
      }
      return this.classStudentMapper.hasActiveMembershipUnderMonitor(
        studentProfileId,
        monitor.id,
        client
      );
    }

    const teacherProfileId = await this.resolveTeacherProfileId(actor, client);
    if (!teacherProfileId) {
      return false;
    }
    if (
      await this.timeslotMapper.hasActiveStudentAccessForTeacher(
        teacherProfileId,
        studentProfileId,
        client
      )
    ) {
      return true;
    }
    if (
      await this.classStudentMapper.hasActiveMembershipUnderTeacher(
        studentProfileId,
        teacherProfileId,
        client
      )
    ) {
      return true;
    }
    return this.classStudentMapper.hasActiveMembershipInScheduledClassForTeacher(
      studentProfileId,
      teacherProfileId,
      client
    );
  }

  private async canReadClass(
    actor: LearningProgressActor,
    classId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const groupClass = await this.classMapper.findById(classId, client);
    if (!groupClass) {
      return false;
    }

    if (actor.role === 'monitor') {
      const monitor = await this.resolveMonitorProfile(actor, client);
      return Boolean(monitor) && groupClass.monitorProfileId === monitor?.id;
    }

    if (actor.role === 'teacher') {
      const teacherProfileId = await this.resolveTeacherProfileId(actor, client);
      if (!teacherProfileId) {
        return false;
      }
      if (groupClass.teacherProfileId === teacherProfileId) {
        return true;
      }
      // Read parity with update: a substitute teacher holding a SCHEDULED class lesson
      // may read the class progress they are expected to update.
      const hasScheduledLesson =
        (await this.timeslotMapper.countScheduledByClass(classId, client)) > 0;
      if (
        hasScheduledLesson &&
        (await this.timeslotMapper.hasScheduledClassForTeacher(
          classId,
          teacherProfileId,
          client
        ))
      ) {
        return true;
      }
      // Former substitute/cover teachers who actually taught a class retain read-only
      // history access after the class is archived or dissolved.
      return this.timeslotMapper.hasTeacherTaughtInClass(
        classId,
        teacherProfileId,
        client
      );
    }

    return this.classStudentMapper.hasReadableMemberForParentAccount(
      classId,
      actor.accountId,
      client
    );
  }

  private async canManageStudentBindings(
    actor: LearningProgressActor,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (actor.role === 'parent') {
      return this.studentProfileMapper.isOwnedByAccount(
        studentProfileId,
        actor.accountId,
        client
      );
    }

    if (actor.role === 'monitor') {
      const student = await this.studentProfileMapper.findById(studentProfileId, client);
      if (!student || (student.status !== 'ACTIVE' && student.status !== 'UNBOUND')) {
        return false;
      }
      const monitor = await this.resolveMonitorProfile(actor, client);
      if (!monitor || monitor.status === 'RESIGNED') {
        return false;
      }
      if (student.trialOwnerMonitorId === monitor.id) {
        return true;
      }
      if (
        await this.studentProfileMapper.hasMonitorDynamicAccess(
          monitor.id,
          monitor.accountId ?? actor.accountId,
          studentProfileId,
          client
        )
      ) {
        return true;
      }
      if (
        await this.timeslotMapper.hasNonCancelledLessonUnderMonitor(
          studentProfileId,
          monitor.id,
          client
        )
      ) {
        return true;
      }
      return this.classStudentMapper.hasActiveMembershipUnderMonitor(
        studentProfileId,
        monitor.id,
        client
      );
    }

    return false;
  }

  private async canManageClassBindings(
    actor: LearningProgressActor,
    classId: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (actor.role !== 'monitor') {
      return false;
    }

    const groupClass = await this.classMapper.findById(classId, client);
    if (!groupClass) {
      return false;
    }
    if (groupClass.status === 'ARCHIVED' || groupClass.status === 'DISSOLVED_EARLY') {
      return false;
    }

    const monitor = await this.resolveMonitorProfile(actor, client);
    return (
      monitor !== null &&
      monitor.status === 'ACTIVE' &&
      groupClass.monitorProfileId === monitor.id
    );
  }

  private async canBindStudentCourseware(
    actor: LearningProgressActor,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (await this.canManageStudentBindings(actor, studentProfileId, client)) {
      return true;
    }

    if (actor.role !== 'teacher') {
      return false;
    }

    const student = await this.studentProfileMapper.findById(studentProfileId, client);
    if (!student || (student.status !== 'ACTIVE' && student.status !== 'UNBOUND')) {
      return false;
    }

    const teacherProfileId = await this.resolveTeacherProfileId(actor, client);
    if (!teacherProfileId) {
      return false;
    }
    if (
      await this.timeslotMapper.hasScheduledOneOnOneForTeacher(
        studentProfileId,
        teacherProfileId,
        client
      )
    ) {
      return true;
    }
    return this.timeslotMapper.hasRecentCompletedOneOnOneForTeacher(
      studentProfileId,
      teacherProfileId,
      7,
      client
    );
  }

  private async canUpdateStudentProgress(
    actor: LearningProgressActor,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const student = await this.studentProfileMapper.findById(studentProfileId, client);
    if (!student || (student.status !== 'ACTIVE' && student.status !== 'UNBOUND')) {
      return false;
    }

    if (await this.canManageStudentBindings(actor, studentProfileId, client)) {
      return true;
    }

    if (actor.role !== 'teacher') {
      return false;
    }

    const teacherProfileId = await this.resolveTeacherProfileId(actor, client);
    if (!teacherProfileId) {
      return false;
    }
    if (
      await this.timeslotMapper.hasScheduledOneOnOneForTeacher(
        studentProfileId,
        teacherProfileId,
        client
      )
    ) {
      return true;
    }
    if (
      await this.timeslotMapper.hasRecentCompletedOneOnOneForTeacher(
        studentProfileId,
        teacherProfileId,
        7,
        client
      )
    ) {
      return true;
    }
    if (
      await this.classStudentMapper.hasActiveMembershipUnderTeacher(
        studentProfileId,
        teacherProfileId,
        client
      )
    ) {
      return true;
    }
    return this.classStudentMapper.hasActiveMembershipInScheduledClassForTeacher(
      studentProfileId,
      teacherProfileId,
      client
    );
  }

  private async canUpdateClassProgress(
    actor: LearningProgressActor,
    classId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const groupClass = await this.classMapper.findById(classId, client);
    if (!groupClass) {
      return false;
    }
    if (groupClass.status === 'ARCHIVED' || groupClass.status === 'DISSOLVED_EARLY') {
      return false;
    }

    if (await this.canManageClassBindings(actor, classId, client)) {
      return true;
    }

    if (actor.role !== 'teacher') {
      return false;
    }

    const teacherProfileId = await this.resolveTeacherProfileId(actor, client);
    if (!teacherProfileId) {
      return false;
    }

    const hasScheduledLesson =
      (await this.timeslotMapper.countScheduledByClass(classId, client)) > 0;
    if (!hasScheduledLesson) {
      return false;
    }
    if (groupClass.teacherProfileId === teacherProfileId) {
      return true;
    }
    return this.timeslotMapper.hasScheduledClassForTeacher(
      classId,
      teacherProfileId,
      client
    );
  }
}
