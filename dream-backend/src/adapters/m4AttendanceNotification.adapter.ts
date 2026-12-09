/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { executeTx as defaultExecuteTx, type DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  ClassStudentMapper,
  MonitorProfileMapper,
  NotificationCenterService,
  StudentProfileMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  type AttendanceNotificationEvent,
  type BusinessView,
  type CardSurface,
  type ControlledNotificationTag,
  type M4AttendanceNotificationPort,
  type NotificationDispatchItem,
  type PreparedDispatchHandle,
  type TeacherProfileRecord,
  type TimeslotRecord,
} from '@topeetop/dream-core';

export interface M4AttendanceNotificationAdapterDeps {
  notificationCenterService: NotificationCenterService;
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  classStudentMapper?: ClassStudentMapper;
  classMapper?: ClassMapper;
  logger?: Pick<Console, 'error'>;
}

interface NotificationRecipient {
  accountId: string;
  businessView: BusinessView;
}

const ATTENDANCE_ALERT_EVENT_MARKERS = ['SUBSTITUTION', 'LEAVE', 'RELEASE', 'ATTENDANCE'] as const;
const WARNING_SURFACE_EVENT_MARKERS = ['URGENT', 'RELEASE'] as const;

const EVENT_LABELS: Record<string, { zh: string; en: string }> = {
  ATTENDANCE_EXCEPTION: { zh: '考勤异常', en: 'Attendance exception' },
  ANOMALY_REFUND_UNATTENDED: { zh: '异常退费（未上课）', en: 'Anomaly refund (unattended)' },
  ONE_STEP_SUBSTITUTION: { zh: '一步代课', en: 'One-step substitution' },
  ASSIGN_SUBSTITUTION: { zh: '指派代课', en: 'Substitution assigned' },
  REVOKE_SUBSTITUTION: { zh: '撤销代课', en: 'Substitution revoked' },
  TIMEOUT_RELEASE_PENDING_SUBSTITUTION: {
    zh: '超时释放待代课',
    en: 'Timed-out substitution released',
  },
  ONE_ON_ONE_LEAVE: { zh: '1v1 请假', en: 'One-on-one leave' },
  SAME_TEACHER_MOVE: { zh: '同老师调课', en: 'Same-teacher reschedule' },
  CHANGE_STUDENT: { zh: '更换学员', en: 'Student changed' },
  TEACHER_LEAVE: { zh: '老师请假', en: 'Teacher leave' },
  TEACHER_LEAVE_RESUME: { zh: '老师请假恢复', en: 'Teacher leave resumed' },
};

function uniqueIds(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}

function includesMarker(eventType: string, markers: readonly string[]): boolean {
  const normalized = eventType.toUpperCase();
  return markers.some((marker) => normalized.includes(marker));
}

function resolveControlledTag(eventType: string): ControlledNotificationTag {
  return includesMarker(eventType, ATTENDANCE_ALERT_EVENT_MARKERS)
    ? 'ATTENDANCE_ALERT'
    : 'LESSON_CHANGE';
}

function resolveCardSurface(eventType: string): CardSurface {
  return includesMarker(eventType, WARNING_SURFACE_EVENT_MARKERS) ? 'WARNING_YELLOW' : 'NEUTRAL';
}

function resolveEventLabel(eventType: string): { zh: string; en: string } {
  return (
    EVENT_LABELS[eventType] ?? {
      zh: `课次事件（${eventType}）`,
      en: `Lesson event (${eventType})`,
    }
  );
}

function compareTimeslots(left: TimeslotRecord, right: TimeslotRecord): number {
  const leftKey = `${left.lessonDate ?? ''}T${left.slotStartAt ?? ''}:${left.id}`;
  const rightKey = `${right.lessonDate ?? ''}T${right.slotStartAt ?? ''}:${right.id}`;
  return leftKey.localeCompare(rightKey);
}

/**
 * Infrastructure adapter dispatching M3 attendance notifications through the M4
 * notification center. Zero SQL: resolution goes through mappers, delivery through
 * `NotificationCenterService`.
 */
export class M4AttendanceNotificationAdapter implements M4AttendanceNotificationPort {
  private readonly notificationCenterService: NotificationCenterService;
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly classMapper: ClassMapper;
  private readonly logger: Pick<Console, 'error'>;

  constructor(deps: M4AttendanceNotificationAdapterDeps) {
    this.notificationCenterService = deps.notificationCenterService;
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.logger = deps.logger ?? console;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  async dispatchAfterCommit(event: AttendanceNotificationEvent): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error(
          '[m4-attendance-notification] notification center is not ready; skipping dispatch',
          event.eventType
        );
        return;
      }

      const timeslotIds = uniqueIds(event.timeslotIds);
      if (timeslotIds.length === 0) {
        return;
      }

      const timeslots = await this.timeslotMapper.findByIds(timeslotIds);
      if (timeslots.length === 0) {
        return;
      }

      const sortedTimeslots = [...timeslots].sort(compareTimeslots);
      const recipients = await this.resolveRecipients(sortedTimeslots, event.actorAccountId);
      if (recipients.length === 0) {
        return;
      }

      const items = this.buildDispatchItems(event, sortedTimeslots, recipients);
      const handle: PreparedDispatchHandle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);
    } catch (error) {
      // Post-commit notification must never fail or roll back the business transaction.
      this.logger.error(
        '[m4-attendance-notification] failed to dispatch attendance notification',
        error
      );
    }
  }

  private async resolveRecipients(
    timeslots: TimeslotRecord[],
    actorAccountId: string
  ): Promise<NotificationRecipient[]> {
    const teacherIds = uniqueIds(
      timeslots.flatMap((timeslot) => [
        timeslot.originalTeacherId ?? null,
        timeslot.currentTeacherId ?? null,
      ])
    );
    const teachers = new Map<string, TeacherProfileRecord>();
    await Promise.all(
      teacherIds.map(async (teacherId) => {
        const teacher = await this.teacherProfileMapper.findById(teacherId);
        if (teacher) {
          teachers.set(teacherId, teacher);
        }
      })
    );

    const classIds = uniqueIds(
      timeslots
        .filter((timeslot) => timeslot.slotKind === 'GROUP' && timeslot.classId)
        .map((timeslot) => timeslot.classId)
    );
    const classes = new Map<string, { monitorProfileId: string | null }>();
    await Promise.all(
      classIds.map(async (classId) => {
        const groupClass = await this.classMapper.findById(classId);
        if (groupClass) {
          classes.set(classId, { monitorProfileId: groupClass.monitorProfileId });
        }
      })
    );

    const classStudentIds = new Map<string, string[]>();
    await Promise.all(
      classIds.map(async (classId) => {
        const memberships = await this.classStudentMapper.listByClassId(classId, ['ACTIVE']);
        classStudentIds.set(
          classId,
          uniqueIds(memberships.map((membership) => membership.studentProfileId))
        );
      })
    );

    const monitorProfileIds = uniqueIds([
      ...classIds.map((classId) => classes.get(classId)?.monitorProfileId ?? null),
      ...timeslots
        .filter((timeslot) => timeslot.slotKind !== 'GROUP')
        .map((timeslot) => {
          const originalTeacher = timeslot.originalTeacherId
            ? teachers.get(timeslot.originalTeacherId)
            : null;
          return originalTeacher?.monitorProfileId ?? null;
        }),
    ]);
    const monitors = new Map<string, { accountId: string }>();
    await Promise.all(
      monitorProfileIds.map(async (monitorProfileId) => {
        const monitor = await this.monitorProfileMapper.findById(monitorProfileId);
        if (monitor) {
          monitors.set(monitorProfileId, { accountId: monitor.accountId });
        }
      })
    );

    const studentProfileIds = uniqueIds([
      ...Array.from(classStudentIds.values()).flat(),
      ...timeslots
        .filter((timeslot) => timeslot.slotKind !== 'GROUP')
        .map(
          (timeslot) => timeslot.actualStudentProfileId ?? timeslot.studentProfileId ?? null
        ),
    ]);
    const students = new Map<string, { accountId: string | null }>();
    await Promise.all(
      studentProfileIds.map(async (studentProfileId) => {
        const student = await this.studentProfileMapper.findById(studentProfileId);
        if (student) {
          students.set(studentProfileId, { accountId: student.accountId ?? null });
        }
      })
    );

    const recipients = new Map<string, NotificationRecipient>();
    const addRecipient = (
      accountId: string | null | undefined,
      businessView: BusinessView
    ): void => {
      if (!accountId || accountId === actorAccountId || recipients.has(accountId)) {
        return;
      }
      recipients.set(accountId, { accountId, businessView });
    };

    for (const timeslot of timeslots) {
      const originalTeacher = timeslot.originalTeacherId
        ? teachers.get(timeslot.originalTeacherId)
        : undefined;
      const currentTeacher = timeslot.currentTeacherId
        ? teachers.get(timeslot.currentTeacherId)
        : undefined;
      addRecipient(originalTeacher?.accountId, 'TEACHER');
      addRecipient(currentTeacher?.accountId, 'TEACHER');

      if (timeslot.slotKind === 'GROUP' && timeslot.classId) {
        const groupClass = classes.get(timeslot.classId);
        const monitor = groupClass?.monitorProfileId
          ? monitors.get(groupClass.monitorProfileId)
          : undefined;
        addRecipient(monitor?.accountId, 'MONITOR');
      } else {
        const monitor = originalTeacher?.monitorProfileId
          ? monitors.get(originalTeacher.monitorProfileId)
          : undefined;
        addRecipient(monitor?.accountId, 'MONITOR');
      }
    }

    for (const timeslot of timeslots) {
      if (timeslot.slotKind === 'GROUP' && timeslot.classId) {
        for (const studentProfileId of classStudentIds.get(timeslot.classId) ?? []) {
          addRecipient(students.get(studentProfileId)?.accountId, 'PARENT');
        }
      } else {
        const studentProfileId =
          timeslot.actualStudentProfileId ?? timeslot.studentProfileId ?? null;
        addRecipient(
          studentProfileId ? students.get(studentProfileId)?.accountId : null,
          'PARENT'
        );
      }
    }

    return Array.from(recipients.values());
  }

  private buildDispatchItems(
    event: AttendanceNotificationEvent,
    timeslots: TimeslotRecord[],
    recipients: NotificationRecipient[]
  ): NotificationDispatchItem[] {
    const anchorTimeslot = timeslots[0];
    const anchor = anchorTimeslot.lessonDate ?? anchorTimeslot.id;
    const dedupKey = `${event.eventType}:${anchorTimeslot.id}:${anchor}`;
    const controlledTag = resolveControlledTag(event.eventType);
    const cardSurface = resolveCardSurface(event.eventType);
    const label = resolveEventLabel(event.eventType);
    const lessonDates = uniqueIds(timeslots.map((timeslot) => timeslot.lessonDate));
    const dateSummary = lessonDates.length > 0 ? lessonDates.join(' / ') : '-';
    const slotSummary = timeslots
      .map((timeslot) =>
        `${timeslot.lessonDate ?? ''} ${timeslot.slotStartAt ?? ''}-${timeslot.slotEndAt ?? ''}`.trim()
      )
      .filter((entry) => entry.length > 0)
      .join('; ');

    return recipients.map((recipient) => ({
      recipientAccountId: recipient.accountId,
      businessView: recipient.businessView,
      controlledTag,
      cardSurface,
      titleZh: `${label.zh}通知`,
      titleEn: `${label.en} Notification`,
      summaryZh: `课次：${dateSummary}（${timeslots.length} 节）`,
      summaryEn: `Lessons: ${dateSummary} (${timeslots.length} slots)`,
      bodyZh: `事件：${label.zh}（${event.eventType}）。课次：${slotSummary}`,
      bodyEn: `Event: ${label.en} (${event.eventType}). Lessons: ${slotSummary}`,
      targetEntityType: 'TIMESLOT',
      targetEntityId: anchorTimeslot.id,
      dedupKey,
      sendEmail: false,
    }));
  }
}
