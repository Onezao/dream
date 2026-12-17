/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { executeTx as defaultExecuteTx, type DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  ClassStudentMapper,
  EntityDisplayCacheService,
  LearningProgressMapper,
  MonitorProfileMapper,
  NotificationCenterService,
  renderNotificationTemplate,
  StudentProfileMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  type AttendanceNotificationEvent,
  type BusinessView,
  type CardSurface,
  type ControlledNotificationTag,
  type M4AttendanceNotificationPort,
  type NotificationDispatchItem,
  type NotificationTemplateKey,
  type PreparedDispatchHandle,
  type ScheduleDisplayInput,
  type StudentDisplayInput,
  type TeacherProfileRecord,
  type TimeslotRecord,
} from '@topeetop/dream-core';

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function resolveTimeWindowCardSurface(
  lessonStartAtMs?: number | null,
  nowMs = Date.now()
): CardSurface {
  if (lessonStartAtMs == null || !Number.isFinite(lessonStartAtMs)) {
    return 'NEUTRAL';
  }
  const diffMs = lessonStartAtMs - nowMs;
  if (diffMs < THREE_HOURS_MS) {
    return 'URGENT_RED';
  }
  if (diffMs < TWENTY_FOUR_HOURS_MS) {
    return 'WARNING_YELLOW';
  }
  return 'NEUTRAL';
}

export interface M4AttendanceNotificationAdapterDeps {
  notificationCenterService: NotificationCenterService;
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  classStudentMapper?: ClassStudentMapper;
  classMapper?: ClassMapper;
  learningProgressMapper?: LearningProgressMapper;
  entityDisplayCacheService?: EntityDisplayCacheService;
  now?: () => Date;
  logger?: Pick<Console, 'error'>;
}

interface NotificationRecipientItem {
  accountId: string;
  businessView: BusinessView;
  cardSurface: CardSurface;
  sendEmail: boolean;
  dedupKeySuffix?: string;
  titleZhOverride?: string;
  titleEnOverride?: string;
  summaryZhOverride?: string;
  summaryEnOverride?: string;
  bodyZhOverride?: string;
  bodyEnOverride?: string;
  includeNoteExcerpt?: boolean;
  isCrossGroupRescueNotice?: boolean;
}

interface AttendanceDisplayContext {
  teacherNames: Map<string, string>;
  classNames: Map<string, string>;
  studentDisplays: Map<string, StudentDisplayInput>;
  studentParentDisplays: Map<string, StudentDisplayInput>;
}

const ATTENDANCE_TEMPLATE_KEY_MAP: Record<string, NotificationTemplateKey> = {
  ATTENDANCE_EXCEPTION: 'M3B_ATTENDANCE_EXCEPTION',
  ANOMALY_REFUND_UNATTENDED: 'M3B_ANOMALY_REFUND_UNATTENDED',
  ONE_STEP_SUBSTITUTION: 'M3B_ONE_STEP_SUBSTITUTION',
  ONE_STEP_LEAVE_ONLY: 'M3B_ONE_STEP_LEAVE_ONLY',
  ASSIGN_SUBSTITUTION: 'M3B_ASSIGN_SUBSTITUTION',
  REVOKE_SUBSTITUTION: 'M3B_REVOKE_SUBSTITUTION',
  TIMEOUT_RELEASE_PENDING_SUBSTITUTION: 'M3B_TIMEOUT_RELEASE',
  PARENT_PENDING_RELEASE: 'M3B_PARENT_PENDING_RELEASE',
  ONE_ON_ONE_LEAVE: 'M3B_ONE_ON_ONE_LEAVE',
  SAME_TEACHER_MOVE: 'M3B_SAME_TEACHER_MOVE',
  CHANGE_STUDENT: 'M3B_CHANGE_STUDENT',
  TEACHER_LEAVE: 'M3B_TEACHER_LEAVE',
  TEACHER_LEAVE_RESUME: 'M3B_TEACHER_LEAVE_RESUME',
  GROUP_PAUSE: 'M3B_GROUP_PAUSE',
};

function resolveAttendanceTemplateKey(eventType: string): NotificationTemplateKey {
  return ATTENDANCE_TEMPLATE_KEY_MAP[eventType] ?? 'M3B_ATTENDANCE_EXCEPTION';
}

function parseSlotValue(raw: unknown): ScheduleDisplayInput | undefined {
  if (!raw) {
    return undefined;
  }
  if (typeof raw === 'string') {
    const match = /(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?:-(\d{2}:\d{2}))?/.exec(raw);
    if (match) {
      return {
        mode: 'SINGLE_OR_FEW',
        slots: [{ lessonDate: match[1], startAt: match[2], endAt: match[3] }],
      };
    }
    return undefined;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const lessonDate = typeof obj.lessonDate === 'string' ? obj.lessonDate.trim() : '';
    const startAt =
      typeof obj.startAt === 'string'
        ? obj.startAt.trim()
        : typeof obj.slotStartAt === 'string'
          ? obj.slotStartAt.trim()
          : '';
    const endAt =
      typeof obj.endAt === 'string'
        ? obj.endAt.trim()
        : typeof obj.slotEndAt === 'string'
          ? obj.slotEndAt.trim()
          : undefined;
    if (lessonDate && startAt) {
      return {
        mode: 'SINGLE_OR_FEW',
        slots: [{ lessonDate, startAt, endAt }],
      };
    }
  }
  return undefined;
}

function buildScheduleFromTimeslots(
  timeslots: TimeslotRecord[],
  payloadLessonDate: string | null,
  payloadSlotStarts: string[]
): ScheduleDisplayInput | undefined {
  const slots = timeslots
    .filter((ts) => Boolean(ts.lessonDate && ts.slotStartAt))
    .map((ts) => ({
      lessonDate: ts.lessonDate!,
      startAt: ts.slotStartAt!,
      endAt: ts.slotEndAt ?? undefined,
    }));
  if (slots.length > 0) {
    return { mode: 'SINGLE_OR_FEW', slots, totalLessons: timeslots.length };
  }
  if (payloadLessonDate && payloadSlotStarts.length > 0) {
    return {
      mode: 'SINGLE_OR_FEW',
      slots: payloadSlotStarts.map((startAt) => ({ lessonDate: payloadLessonDate, startAt })),
      totalLessons: timeslots.length,
    };
  }
  return undefined;
}

const ATTENDANCE_ALERT_EVENT_MARKERS = ['SUBSTITUTION', 'LEAVE', 'RELEASE', 'ATTENDANCE', 'PAUSE'] as const;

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

function sanitizeNoteExcerpt(raw: unknown, maxLen = 120): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[redacted]')
    .replace(/\b\d{7,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return null;
  }
  if (cleaned.length <= maxLen) {
    return cleaned;
  }
  return `${cleaned.slice(0, Math.max(0, maxLen - 3))}...`;
}

function readStringArrayPayload(payload: Record<string, unknown> | undefined, key: string): string[] {
  const value = payload?.[key];
  if (!Array.isArray(value)) {
    return [];
  }
  return uniqueIds(value.map((item) => (typeof item === 'string' ? item : null)));
}

function readStringPayload(
  payload: Record<string, unknown> | undefined,
  key: string
): string | null {
  const value = payload?.[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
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
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;
  private readonly now: () => Date;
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
    this.learningProgressMapper =
      deps.learningProgressMapper ?? new LearningProgressMapper(deps.db);
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
    this.now = deps.now ?? (() => new Date());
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
      const timeWindowSurface = this.resolveEventTimeWindowSurface(event, sortedTimeslots);
      const noteExcerpt = await this.resolveNoteExcerpt(event, sortedTimeslots);
      const { recipients, displayContext } = await this.resolveRecipientsAndDisplay(
        event,
        sortedTimeslots,
        timeWindowSurface
      );
      if (recipients.length === 0) {
        return;
      }

      const items = this.buildDispatchItems(
        event,
        sortedTimeslots,
        recipients,
        noteExcerpt,
        displayContext
      );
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

  private resolveEventTimeWindowSurface(
    event: AttendanceNotificationEvent,
    timeslots: TimeslotRecord[]
  ): CardSurface {
    const startMsList = timeslots
      .map((ts) => (ts.lessonStartAt ? ts.lessonStartAt.getTime() : null))
      .filter((ms): ms is number => ms != null && Number.isFinite(ms));
    const payloadStartMs =
      typeof event.payload?.lessonStartAtMs === 'number' &&
      Number.isFinite(event.payload.lessonStartAtMs)
        ? event.payload.lessonStartAtMs
        : null;
    const earliestStartMs =
      startMsList.length > 0 ? Math.min(...startMsList) : payloadStartMs;
    return resolveTimeWindowCardSurface(earliestStartMs, this.now().getTime());
  }

  private async resolveNoteExcerpt(
    event: AttendanceNotificationEvent,
    timeslots: TimeslotRecord[]
  ): Promise<string | null> {
    if (
      event.eventType !== 'ONE_STEP_SUBSTITUTION' &&
      event.eventType !== 'ASSIGN_SUBSTITUTION'
    ) {
      return null;
    }

    const payloadProcess = sanitizeNoteExcerpt(event.payload?.processNote);
    const payloadStudent = sanitizeNoteExcerpt(event.payload?.studentNote);
    if (payloadProcess || payloadStudent) {
      return [
        payloadProcess ? `Process Note: ${payloadProcess}` : null,
        payloadStudent ? `Student Note: ${payloadStudent}` : null,
      ]
        .filter(Boolean)
        .join(' | ');
    }

    const anchor = timeslots[0];
    let processNote: string | null = null;
    let studentNote: string | null = null;

    try {
      if (anchor.slotKind === 'GROUP' && anchor.classId) {
        const bindings = await this.learningProgressMapper.listActiveByTarget(
          'CLASS',
          anchor.classId
        );
        const firstNote = bindings.find((b) => b.processNote && b.processNote.trim().length > 0);
        processNote = sanitizeNoteExcerpt(firstNote?.processNote);
      } else {
        const studentId = anchor.actualStudentProfileId ?? anchor.studentProfileId;
        if (studentId) {
          const [student, bindings] = await Promise.all([
            this.studentProfileMapper.findById(studentId),
            this.learningProgressMapper.listActiveByTarget('STUDENT', studentId),
          ]);
          studentNote = sanitizeNoteExcerpt(student?.studentNote);
          const firstNote = bindings.find(
            (b) => b.processNote && b.processNote.trim().length > 0
          );
          processNote = sanitizeNoteExcerpt(firstNote?.processNote);
        }
      }
    } catch {
      // Note lookup is best-effort and must not block notification dispatch.
    }

    if (!processNote && !studentNote) {
      return null;
    }
    return [
      processNote ? `Process Note: ${processNote}` : null,
      studentNote ? `Student Note: ${studentNote}` : null,
    ]
      .filter(Boolean)
      .join(' | ');
  }

  private async resolveRecipientsAndDisplay(
    event: AttendanceNotificationEvent,
    timeslots: TimeslotRecord[],
    timeWindowSurface: CardSurface
  ): Promise<{
    recipients: NotificationRecipientItem[];
    displayContext: AttendanceDisplayContext;
  }> {
    const actorAccountId = event.actorAccountId;
    const isSubstitutionAssign =
      event.eventType === 'ONE_STEP_SUBSTITUTION' ||
      event.eventType === 'ASSIGN_SUBSTITUTION';
    const isRevokeSub = event.eventType === 'REVOKE_SUBSTITUTION';
    const isTeacherLeave = event.eventType === 'TEACHER_LEAVE';
    const isGroupPause = event.eventType === 'GROUP_PAUSE';
    const isChangeStudent = event.eventType === 'CHANGE_STUDENT';
    const isUnder3h = timeWindowSurface === 'URGENT_RED';
    const isUnder24h =
      timeWindowSurface === 'URGENT_RED' || timeWindowSurface === 'WARNING_YELLOW';

    const payloadPrevTeacherId =
      readStringPayload(event.payload, 'previousTeacherId') ??
      readStringPayload(event.payload, 'originalTeacherId');
    const payloadPrevSubTeacherId = readStringPayload(event.payload, 'previousSubTeacherId');
    const payloadRevokedSubTeacherIds = readStringArrayPayload(
      event.payload,
      'revokedSubTeacherIds'
    );
    const payloadPrevStudentId = readStringPayload(event.payload, 'previousStudentProfileId');
    const payloadActualStudentId = readStringPayload(event.payload, 'actualStudentProfileId');
    const payloadAffectedStudentIds = readStringArrayPayload(
      event.payload,
      'affectedStudentProfileIds'
    );
    const payloadClassId = readStringPayload(event.payload, 'classId');

    const teacherIds = uniqueIds([
      ...timeslots.flatMap((timeslot) => [
        timeslot.originalTeacherId ?? null,
        timeslot.currentTeacherId ?? null,
      ]),
      payloadPrevTeacherId,
      payloadPrevSubTeacherId,
      ...payloadRevokedSubTeacherIds,
    ]);
    const teachers = new Map<string, TeacherProfileRecord>();
    await Promise.all(
      teacherIds.map(async (teacherId) => {
        const teacher = await this.teacherProfileMapper.findById(teacherId);
        if (teacher) {
          teachers.set(teacherId, teacher);
        }
      })
    );

    const classIds = uniqueIds([
      ...timeslots
        .filter((timeslot) => timeslot.slotKind === 'GROUP' && timeslot.classId)
        .map((timeslot) => timeslot.classId),
      payloadClassId,
    ]);
    const classes = new Map<string, { monitorProfileId: string | null; name?: string }>();
    await Promise.all(
      classIds.map(async (classId) => {
        const groupClass = await this.classMapper.findById(classId);
        if (groupClass) {
          classes.set(classId, {
            monitorProfileId: groupClass.monitorProfileId,
            name: groupClass.name,
          });
        }
      })
    );

    const classStudentIds = new Map<string, string[]>();
    await Promise.all(
      classIds.map(async (classId) => {
        const memberships = await this.classStudentMapper.listByClassId(classId, ['ACTIVE']);
        const memberIds = uniqueIds(memberships.map((membership) => membership.studentProfileId));
        classStudentIds.set(
          classId,
          memberIds.length > 0 ? memberIds : payloadAffectedStudentIds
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
      event.origOwnerMonitorId ?? null,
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
      ...payloadAffectedStudentIds,
      ...timeslots
        .filter((timeslot) => timeslot.slotKind !== 'GROUP')
        .map(
          (timeslot) => timeslot.actualStudentProfileId ?? timeslot.studentProfileId ?? null
        ),
      payloadPrevStudentId,
      payloadActualStudentId,
    ]);
    const students = new Map<
      string,
      { accountId: string | null; canonicalEnglishName: string; petName: string | null }
    >();
    await Promise.all(
      studentProfileIds.map(async (studentProfileId) => {
        const student = await this.studentProfileMapper.findById(studentProfileId);
        if (student) {
          const canonicalEnglishName = student.englishName || student.nickname || '';
          const trimmedPetName = student.realName?.trim();
          students.set(studentProfileId, {
            accountId: student.accountId ?? null,
            canonicalEnglishName,
            petName: trimmedPetName && trimmedPetName.length > 0 ? trimmedPetName : null,
          });
        }
      })
    );

    const recipients = new Map<string, NotificationRecipientItem>();
    const upsertRecipient = (item: NotificationRecipientItem, overwrite = false): void => {
      if (!item.accountId || item.accountId === actorAccountId) {
        return;
      }
      if (!overwrite && recipients.has(item.accountId)) {
        return;
      }
      recipients.set(item.accountId, item);
    };

    const effectiveSurface: CardSurface = isChangeStudent ? 'NEUTRAL' : timeWindowSurface;

    // 1. Teachers
    if (isRevokeSub) {
      const revokedSubIds = uniqueIds([
        payloadPrevSubTeacherId,
        ...timeslots.map((ts) =>
          ts.currentTeacherId && ts.currentTeacherId !== ts.originalTeacherId
            ? ts.currentTeacherId
            : null
        ),
      ]);
      for (const subId of revokedSubIds) {
        const subTeacher = teachers.get(subId);
        if (subTeacher?.accountId) {
          upsertRecipient({
            accountId: subTeacher.accountId,
            businessView: 'TEACHER',
            cardSurface: effectiveSurface,
            sendEmail: true,
          });
        }
      }
      for (const timeslot of timeslots) {
        const origTeacher = timeslot.originalTeacherId
          ? teachers.get(timeslot.originalTeacherId)
          : undefined;
        if (origTeacher?.accountId) {
          upsertRecipient({
            accountId: origTeacher.accountId,
            businessView: 'TEACHER',
            cardSurface: effectiveSurface,
            sendEmail: false,
          });
        }
      }
    } else if (isGroupPause) {
      const prevTeacherIds = uniqueIds([
        payloadPrevTeacherId,
        ...timeslots.flatMap((ts) => [ts.originalTeacherId ?? null, ts.currentTeacherId ?? null]),
      ]);
      for (const teacherId of prevTeacherIds) {
        const teacher = teachers.get(teacherId);
        if (teacher?.accountId) {
          upsertRecipient({
            accountId: teacher.accountId,
            businessView: 'TEACHER',
            cardSurface: effectiveSurface,
            sendEmail: false,
          });
        }
      }
    } else {
      for (const subId of payloadRevokedSubTeacherIds) {
        const subTeacher = teachers.get(subId);
        if (subTeacher?.accountId) {
          upsertRecipient({
            accountId: subTeacher.accountId,
            businessView: 'TEACHER',
            cardSurface: effectiveSurface,
            sendEmail: true,
          });
        }
      }
      for (const timeslot of timeslots) {
        const originalTeacher = timeslot.originalTeacherId
          ? teachers.get(timeslot.originalTeacherId)
          : undefined;
        const currentTeacher = timeslot.currentTeacherId
          ? teachers.get(timeslot.currentTeacherId)
          : undefined;
        if (originalTeacher?.accountId) {
          upsertRecipient({
            accountId: originalTeacher.accountId,
            businessView: 'TEACHER',
            cardSurface: effectiveSurface,
            sendEmail: isSubstitutionAssign,
            includeNoteExcerpt: isSubstitutionAssign,
          });
        }
        if (currentTeacher?.accountId) {
          upsertRecipient({
            accountId: currentTeacher.accountId,
            businessView: 'TEACHER',
            cardSurface: effectiveSurface,
            sendEmail: isSubstitutionAssign,
            includeNoteExcerpt: isSubstitutionAssign,
          });
        }
      }
    }

    // 2. Monitors
    for (const timeslot of timeslots) {
      let monitorProfileId: string | null = null;
      if (timeslot.slotKind === 'GROUP' && timeslot.classId) {
        monitorProfileId = classes.get(timeslot.classId)?.monitorProfileId ?? null;
      } else {
        const originalTeacher = timeslot.originalTeacherId
          ? teachers.get(timeslot.originalTeacherId)
          : undefined;
        monitorProfileId = originalTeacher?.monitorProfileId ?? null;
      }
      const monitor = monitorProfileId ? monitors.get(monitorProfileId) : undefined;
      if (monitor?.accountId) {
        upsertRecipient({
          accountId: monitor.accountId,
          businessView: 'MONITOR',
          cardSurface: effectiveSurface,
          sendEmail: isTeacherLeave ? isUnder24h : false,
        });
      }
    }

    // Cross-group rescue advisory notice (neutral card, no email, replaces generic monitor card for origOwnerMonitor)
    if (event.isCrossGroupRescue && event.origOwnerMonitorId) {
      const origMonitor = monitors.get(event.origOwnerMonitorId);
      if (origMonitor?.accountId) {
        upsertRecipient(
          {
            accountId: origMonitor.accountId,
            businessView: 'MONITOR',
            cardSurface: 'NEUTRAL',
            sendEmail: false,
            dedupKeySuffix: 'CROSS_GROUP_RESCUE',
            isCrossGroupRescueNotice: true,
          },
          true
        );
      }
    }

    // 3. Parents
    if (!isRevokeSub && !isTeacherLeave) {
      if (isChangeStudent) {
        const isCrossFamily = Boolean(event.payload?.isCrossFamily);
        const prevParentAccountId = payloadPrevStudentId
          ? students.get(payloadPrevStudentId)?.accountId
          : null;
        if (prevParentAccountId) {
          upsertRecipient({
            accountId: prevParentAccountId,
            businessView: 'PARENT',
            cardSurface: 'NEUTRAL',
            sendEmail: false,
            dedupKeySuffix: 'ORIG_PAYER',
            titleZhOverride: isCrossFamily ? '跨家庭更换学员知会' : '更换学员通知',
            titleEnOverride: isCrossFamily
              ? 'Cross-Family Student Change Notice'
              : 'Student Changed Notification',
            bodyZhOverride: isCrossFamily
              ? '原出资学员的课次已由教务更换为其他学员上课（费用与原订单归属不变）。'
              : '您预约的课次已更换上课学员。',
            bodyEnOverride: isCrossFamily
              ? 'The attending student for your funded lesson has been changed (order ownership remains unchanged).'
              : 'The attending student for your scheduled lesson has been changed.',
          });
        }
        const newStudentId =
          timeslots[0]?.actualStudentProfileId ??
          timeslots[0]?.studentProfileId ??
          payloadActualStudentId;
        const newParentAccountId = newStudentId ? students.get(newStudentId)?.accountId : null;
        if (newParentAccountId) {
          upsertRecipient({
            accountId: newParentAccountId,
            businessView: 'PARENT',
            cardSurface: 'NEUTRAL',
            sendEmail: false,
          });
        }
      } else if (isGroupPause) {
        const groupStudentIds = uniqueIds([
          ...Array.from(classStudentIds.values()).flat(),
          ...payloadAffectedStudentIds,
        ]);
        for (const studentProfileId of groupStudentIds) {
          const parentAccountId = students.get(studentProfileId)?.accountId;
          if (parentAccountId) {
            upsertRecipient({
              accountId: parentAccountId,
              businessView: 'PARENT',
              cardSurface: effectiveSurface,
              sendEmail: true,
            });
          }
        }
      } else {
        for (const timeslot of timeslots) {
          if (timeslot.slotKind === 'GROUP' && timeslot.classId) {
            for (const studentProfileId of classStudentIds.get(timeslot.classId) ?? []) {
              const parentAccountId = students.get(studentProfileId)?.accountId;
              if (parentAccountId) {
                upsertRecipient({
                  accountId: parentAccountId,
                  businessView: 'PARENT',
                  cardSurface: effectiveSurface,
                  sendEmail: isSubstitutionAssign ? isUnder3h : false,
                });
              }
            }
          } else {
            const studentProfileId =
              timeslot.actualStudentProfileId ?? timeslot.studentProfileId ?? null;
            const parentAccountId = studentProfileId
              ? students.get(studentProfileId)?.accountId
              : null;
            if (parentAccountId) {
              upsertRecipient({
                accountId: parentAccountId,
                businessView: 'PARENT',
                cardSurface: effectiveSurface,
                sendEmail: isSubstitutionAssign ? isUnder3h : false,
              });
            }
          }
        }
      }
    }

    const recipientList = Array.from(recipients.values());
    const teacherNames = new Map<string, string>();
    const classNames = new Map<string, string>();
    const studentDisplays = new Map<string, StudentDisplayInput>();
    const studentParentDisplays = new Map<string, StudentDisplayInput>();

    const isGroupClass =
      timeslots[0]?.slotKind === 'GROUP' || Boolean(timeslots[0]?.classId || payloadClassId);
    const hasOneOnOneParentRecipient =
      !isGroupClass && recipientList.some((r) => r.businessView === 'PARENT');

    if (this.entityDisplayCacheService) {
      const [cachedTeachers, cachedClasses, cachedStudents, cachedParentStudents] =
        await Promise.all([
          teacherIds.length > 0
            ? this.entityDisplayCacheService.getTeacherDisplayByIds(teacherIds)
            : Promise.resolve(new Map()),
          classIds.length > 0
            ? this.entityDisplayCacheService.getClassDisplayByIds(classIds)
            : Promise.resolve(new Map()),
          studentProfileIds.length > 0
            ? this.entityDisplayCacheService.getStudentDisplayByIds(studentProfileIds)
            : Promise.resolve(new Map()),
          hasOneOnOneParentRecipient && studentProfileIds.length > 0
            ? this.entityDisplayCacheService.getStudentParentDisplayByIds(studentProfileIds)
            : Promise.resolve(new Map()),
        ]);

      for (const [id, t] of cachedTeachers.entries()) {
        if (t.displayName) {
          teacherNames.set(id, t.displayName);
        }
      }
      for (const [id, c] of cachedClasses.entries()) {
        if (c.className) {
          classNames.set(id, c.className);
        }
      }
      for (const [id, s] of cachedStudents.entries()) {
        if (s.canonicalEnglishName) {
          studentDisplays.set(id, { canonicalEnglishName: s.canonicalEnglishName });
        }
      }
      for (const [id, s] of cachedParentStudents.entries()) {
        if (s.canonicalEnglishName) {
          studentParentDisplays.set(id, {
            canonicalEnglishName: s.canonicalEnglishName,
            petName: s.petName,
          });
        }
      }
    }

    for (const [id, t] of teachers.entries()) {
      if (!teacherNames.has(id) && t.displayName) {
        teacherNames.set(id, t.displayName);
      }
    }
    for (const [id, c] of classes.entries()) {
      if (!classNames.has(id) && c.name) {
        classNames.set(id, c.name);
      }
    }
    for (const [id, s] of students.entries()) {
      if (!studentDisplays.has(id) && s.canonicalEnglishName) {
        studentDisplays.set(id, { canonicalEnglishName: s.canonicalEnglishName });
      }
      if (hasOneOnOneParentRecipient && !studentParentDisplays.has(id) && s.canonicalEnglishName) {
        studentParentDisplays.set(id, {
          canonicalEnglishName: s.canonicalEnglishName,
          petName: s.petName,
        });
      }
    }

    return {
      recipients: recipientList,
      displayContext: {
        teacherNames,
        classNames,
        studentDisplays,
        studentParentDisplays,
      },
    };
  }

  private buildDispatchItems(
    event: AttendanceNotificationEvent,
    timeslots: TimeslotRecord[],
    recipients: NotificationRecipientItem[],
    noteExcerpt: string | null,
    displayContext: AttendanceDisplayContext
  ): NotificationDispatchItem[] {
    const anchorTimeslot = timeslots[0];
    const payloadLessonDate = readStringPayload(event.payload, 'lessonDate');
    const payloadSlotStarts = readStringArrayPayload(event.payload, 'slotStarts');
    const payloadClassId = readStringPayload(event.payload, 'classId');
    const payloadPrevTeacherId =
      readStringPayload(event.payload, 'previousTeacherId') ??
      readStringPayload(event.payload, 'originalTeacherId');
    const payloadPrevSubTeacherId = readStringPayload(event.payload, 'previousSubTeacherId');
    const payloadRevokedSubTeacherIds = readStringArrayPayload(
      event.payload,
      'revokedSubTeacherIds'
    );
    const payloadPrevStudentId = readStringPayload(event.payload, 'previousStudentProfileId');
    const payloadActualStudentId = readStringPayload(event.payload, 'actualStudentProfileId');

    const anchor = anchorTimeslot.lessonDate ?? payloadLessonDate ?? anchorTimeslot.id;
    const baseDedupKey = `${event.eventType}:${anchorTimeslot.id}:${anchor}`;
    const controlledTag = resolveControlledTag(event.eventType);
    const templateKey = resolveAttendanceTemplateKey(event.eventType);

    const isGroupClass =
      anchorTimeslot.slotKind === 'GROUP' || Boolean(anchorTimeslot.classId || payloadClassId);
    const classId = anchorTimeslot.classId ?? payloadClassId;
    const className = classId ? displayContext.classNames.get(classId) : undefined;

    const originalTeacherId =
      anchorTimeslot.originalTeacherId ?? payloadPrevTeacherId ?? undefined;
    const substituteTeacherId =
      (anchorTimeslot.currentTeacherId &&
      anchorTimeslot.currentTeacherId !== anchorTimeslot.originalTeacherId
        ? anchorTimeslot.currentTeacherId
        : null) ??
      payloadPrevSubTeacherId ??
      payloadRevokedSubTeacherIds[0] ??
      undefined;
    const currentTeacherId = anchorTimeslot.currentTeacherId ?? originalTeacherId;

    const originalTeacherName = originalTeacherId
      ? displayContext.teacherNames.get(originalTeacherId)
      : undefined;
    const substituteTeacherName = substituteTeacherId
      ? displayContext.teacherNames.get(substituteTeacherId)
      : undefined;
    const teacherName =
      (currentTeacherId ? displayContext.teacherNames.get(currentTeacherId) : undefined) ??
      originalTeacherName;

    const studentId =
      anchorTimeslot.actualStudentProfileId ??
      anchorTimeslot.studentProfileId ??
      payloadActualStudentId;
    const oldStudent = payloadPrevStudentId
      ? displayContext.studentDisplays.get(payloadPrevStudentId)
      : undefined;
    const newStudent = studentId ? displayContext.studentDisplays.get(studentId) : undefined;

    const schedule = buildScheduleFromTimeslots(timeslots, payloadLessonDate, payloadSlotStarts);
    const oldSchedule = parseSlotValue(event.payload?.oldSlot);
    const newSchedule = parseSlotValue(event.payload?.newSlot) ?? schedule;
    const exceptionType =
      readStringPayload(event.payload, 'exceptionType') ??
      (event.eventType === 'ATTENDANCE_EXCEPTION' ? 'ANOMALY_PENDING' : undefined);
    const reason = readStringPayload(event.payload, 'reason') ?? undefined;

    return recipients.map((recipient) => {
      const student = studentId
        ? recipient.businessView === 'PARENT' && !isGroupClass
          ? (displayContext.studentParentDisplays.get(studentId) ??
            displayContext.studentDisplays.get(studentId))
          : displayContext.studentDisplays.get(studentId)
        : undefined;

      const rendered = renderNotificationTemplate({
        templateKey,
        businessView: recipient.businessView,
        isGroupClass,
        payload: {
          student,
          oldStudent,
          newStudent,
          className,
          teacherName,
          originalTeacherName,
          substituteTeacherName,
          schedule,
          oldSchedule,
          newSchedule,
          lessonCount: timeslots.length,
          exceptionType,
          noteExcerpt: recipient.includeNoteExcerpt && noteExcerpt ? noteExcerpt : undefined,
          reason,
        },
      });

      const titleZh = recipient.isCrossGroupRescueNotice
        ? `[跨组紧急驰援] ${rendered.titleZh}`
        : (recipient.titleZhOverride ?? rendered.titleZh);
      const titleEn = recipient.isCrossGroupRescueNotice
        ? `[Cross-Group Rescue] ${rendered.titleEn}`
        : (recipient.titleEnOverride ?? rendered.titleEn);

      return {
        recipientAccountId: recipient.accountId,
        businessView: recipient.businessView,
        controlledTag,
        cardSurface: recipient.cardSurface,
        titleZh,
        titleEn,
        summaryZh: recipient.summaryZhOverride ?? rendered.summaryZh,
        summaryEn: recipient.summaryEnOverride ?? rendered.summaryEn,
        bodyZh: recipient.bodyZhOverride ?? rendered.bodyZh,
        bodyEn: recipient.bodyEnOverride ?? rendered.bodyEn,
        actionLabelZh: rendered.actionLabelZh,
        actionLabelEn: rendered.actionLabelEn,
        targetEntityType: 'TIMESLOT',
        targetEntityId: anchorTimeslot.id,
        dedupKey: recipient.dedupKeySuffix
          ? `${baseDedupKey}:${recipient.dedupKeySuffix}`
          : baseDedupKey,
        sendEmail: recipient.sendEmail,
      };
    });
  }
}
