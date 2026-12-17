/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  EntityDisplayCacheService,
  type ClassMapper,
  type ClassStudentMapper,
  type CourseOrderMapper,
  type LearningProgressMapper,
  type MonitorProfileMapper,
  type NotificationCenterService,
  type NotificationDispatchItem,
  type PreparedDispatchHandle,
  type StudentProfileMapper,
  type TeacherProfileMapper,
  type TimeslotMapper,
  type TimeslotRecord,
} from '@topeetop/dream-core';
import {
  M4AttendanceNotificationAdapter,
  resolveTimeWindowCardSurface,
} from '../src/adapters/m4AttendanceNotification.adapter.js';
import { SchedulingNotificationAdapter } from '../src/adapters/schedulingNotification.adapter.js';

const NOW = new Date('2026-12-13T10:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

function createMockDb(): DatabaseService {
  const client = { query: jest.fn().mockResolvedValue({ rows: [] }) } as unknown as PoolClient;
  return {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
  } as unknown as DatabaseService;
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts_1',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord_1',
    studentProfileId: 'stu_1',
    classId: null,
    holderAccountId: 'acc_mon_1',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: 'TEMP',
    cancelledReason: null,
    lessonDate: '2026-12-13',
    slotStartAt: '12:00',
    slotEndAt: '12:30',
    lessonStartAt: new Date(NOW.getTime() + 2 * HOUR_MS),
    lessonEndAt: new Date(NOW.getTime() + 2.5 * HOUR_MS),
    originalTeacherId: 'tch_orig',
    currentTeacherId: 'tch_orig',
    actualStudentProfileId: 'stu_1',
    leaveState: 'NONE',
    scheduleBatchId: 'bat_1',
    completedAt: null,
    transferNote: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function createMockNotificationCenter(): {
  service: NotificationCenterService;
  enqueued: NotificationDispatchItem[];
  enqueueInTx: jest.Mock;
  flushPostCommit: jest.Mock;
} {
  const enqueued: NotificationDispatchItem[] = [];
  const enqueueInTx = jest.fn(
    async (_client: PoolClient, items: NotificationDispatchItem[]): Promise<PreparedDispatchHandle> => {
      enqueued.push(...items);
      return {
        notificationIds: items.map((_, i) => `notif_${i}`),
        recipientAccountIds: items.map((item) => item.recipientAccountId),
        emailPayloads: [],
        flushed: false,
      };
    }
  );
  const flushPostCommit = jest.fn(async () => {});
  const service = {
    isReady: jest.fn(() => true),
    enqueueInTx,
    flushPostCommit,
  } as unknown as NotificationCenterService;
  return { service, enqueued, enqueueInTx, flushPostCommit };
}

describe('M3B-1 M4AttendanceNotificationAdapter & SchedulingNotificationAdapter', () => {
  it('resolveTimeWindowCardSurface grades <3h as URGENT_RED, 3~24h as WARNING_YELLOW, >=24h and null as NEUTRAL', () => {
    const nowMs = NOW.getTime();
    expect(resolveTimeWindowCardSurface(nowMs + 2 * HOUR_MS, nowMs)).toBe('URGENT_RED');
    expect(resolveTimeWindowCardSurface(nowMs + 3 * HOUR_MS, nowMs)).toBe('WARNING_YELLOW');
    expect(resolveTimeWindowCardSurface(nowMs + 23.9 * HOUR_MS, nowMs)).toBe('WARNING_YELLOW');
    expect(resolveTimeWindowCardSurface(nowMs + 24 * HOUR_MS, nowMs)).toBe('NEUTRAL');
    expect(resolveTimeWindowCardSurface(null, nowMs)).toBe('NEUTRAL');
  });

  it('ONE_STEP_SUBSTITUTION sends email to teacher (with sanitized Note excerpt), email to parent only <3h, and URGENT_RED/WARNING_YELLOW/NEUTRAL grading', async () => {
    const buildAdapter = (hoursAhead: number, tsOverrides: Partial<TimeslotRecord> = {}) => {
      const nc = createMockNotificationCenter();
      const ts = makeTimeslot({
        originalTeacherId: 'tch_orig',
        currentTeacherId: 'tch_sub',
        lessonStartAt: new Date(NOW.getTime() + hoursAhead * HOUR_MS),
        ...tsOverrides,
      });
      const adapter = new M4AttendanceNotificationAdapter({
        notificationCenterService: nc.service,
        db: createMockDb(),
        now: () => NOW,
        timeslotMapper: { findByIds: jest.fn(async () => [ts]) } as unknown as TimeslotMapper,
        teacherProfileMapper: {
          findById: jest.fn(async (id: string) => ({
            id,
            accountId: `acc_${id}`,
            monitorProfileId: 'mon_1',
          })),
        } as unknown as TeacherProfileMapper,
        monitorProfileMapper: {
          findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
        } as unknown as MonitorProfileMapper,
        studentProfileMapper: {
          findById: jest.fn(async (id: string) => ({
            id,
            accountId: `acc_${id}`,
            studentNote: '<b>Focus</b> on phonics; call 13800138000 or parent@example.com',
          })),
        } as unknown as StudentProfileMapper,
        classStudentMapper: { listByClassId: jest.fn(async () => []) } as unknown as ClassStudentMapper,
        classMapper: { findById: jest.fn(async () => null) } as unknown as ClassMapper,
        learningProgressMapper: {
          listActiveByTarget: jest.fn(async () => [
            { processNote: 'Unit 3 Lesson 4 completed. Keep encouraging speaking.' },
          ]),
        } as unknown as LearningProgressMapper,
      });
      return { adapter, enqueued: nc.enqueued };
    };

    // <3h -> URGENT_RED, parent sendEmail=true, teacher sendEmail=true + sanitized note excerpt
    const under3h = buildAdapter(1.5);
    await under3h.adapter.dispatchAfterCommit({
      eventType: 'ONE_STEP_SUBSTITUTION',
      actorAccountId: 'acc_mon_1',
      timeslotIds: ['ts_1'],
    });
    const subTeacherItem = under3h.enqueued.find((i) => i.recipientAccountId === 'acc_tch_sub');
    const parentItem = under3h.enqueued.find((i) => i.recipientAccountId === 'acc_stu_1');
    expect(subTeacherItem?.cardSurface).toBe('URGENT_RED');
    expect(subTeacherItem?.sendEmail).toBe(true);
    expect(subTeacherItem?.bodyEn).toContain('Process Note: Unit 3 Lesson 4 completed.');
    expect(subTeacherItem?.bodyEn).toContain('Student Note: Focus on phonics; call [redacted] or [redacted]');
    expect(subTeacherItem?.bodyEn).not.toContain('13800138000');
    expect(subTeacherItem?.bodyEn).not.toContain('parent@example.com');
    expect(parentItem?.cardSurface).toBe('URGENT_RED');
    expect(parentItem?.sendEmail).toBe(true);

    // 3~24h -> WARNING_YELLOW, teacher sendEmail=true, parent sendEmail=false
    const h10 = buildAdapter(10);
    await h10.adapter.dispatchAfterCommit({
      eventType: 'ONE_STEP_SUBSTITUTION',
      actorAccountId: 'acc_mon_1',
      timeslotIds: ['ts_1'],
    });
    expect(h10.enqueued.find((i) => i.recipientAccountId === 'acc_tch_sub')?.cardSurface).toBe(
      'WARNING_YELLOW'
    );
    expect(h10.enqueued.find((i) => i.recipientAccountId === 'acc_tch_sub')?.sendEmail).toBe(true);
    expect(h10.enqueued.find((i) => i.recipientAccountId === 'acc_stu_1')?.cardSurface).toBe(
      'WARNING_YELLOW'
    );
    expect(h10.enqueued.find((i) => i.recipientAccountId === 'acc_stu_1')?.sendEmail).toBe(false);

    // >=24h -> NEUTRAL, teacher sendEmail=true, parent sendEmail=false
    const over24h = buildAdapter(30);
    await over24h.adapter.dispatchAfterCommit({
      eventType: 'ASSIGN_SUBSTITUTION',
      actorAccountId: 'acc_mon_1',
      timeslotIds: ['ts_1'],
    });
    expect(over24h.enqueued.find((i) => i.recipientAccountId === 'acc_tch_sub')?.cardSurface).toBe(
      'NEUTRAL'
    );
    expect(over24h.enqueued.find((i) => i.recipientAccountId === 'acc_tch_sub')?.sendEmail).toBe(
      true
    );
    expect(over24h.enqueued.find((i) => i.recipientAccountId === 'acc_stu_1')?.sendEmail).toBe(
      false
    );
  });

  it('REVOKE_SUBSTITUTION and SAME_TEACHER_MOVE with revokedSubTeacherIds send email to original sub teacher and skip parents on revoke', async () => {
    const nc = createMockNotificationCenter();
    const ts = makeTimeslot({ originalTeacherId: 'tch_orig', currentTeacherId: 'tch_orig' });
    const adapter = new M4AttendanceNotificationAdapter({
      notificationCenterService: nc.service,
      db: createMockDb(),
      now: () => NOW,
      timeslotMapper: { findByIds: jest.fn(async () => [ts]) } as unknown as TimeslotMapper,
      teacherProfileMapper: {
        findById: jest.fn(async (id: string) => ({
          id,
          accountId: `acc_${id}`,
          monitorProfileId: 'mon_1',
        })),
      } as unknown as TeacherProfileMapper,
      monitorProfileMapper: {
        findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
      } as unknown as MonitorProfileMapper,
      studentProfileMapper: {
        findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
      } as unknown as StudentProfileMapper,
      classStudentMapper: { listByClassId: jest.fn(async () => []) } as unknown as ClassStudentMapper,
      classMapper: { findById: jest.fn(async () => null) } as unknown as ClassMapper,
    });

    await adapter.dispatchAfterCommit({
      eventType: 'REVOKE_SUBSTITUTION',
      actorAccountId: 'acc_mon_1',
      timeslotIds: ['ts_1'],
      payload: { previousSubTeacherId: 'tch_sub' },
    });
    expect(nc.enqueued.find((i) => i.recipientAccountId === 'acc_tch_sub')?.sendEmail).toBe(true);
    expect(nc.enqueued.find((i) => i.recipientAccountId === 'acc_tch_orig')?.sendEmail).toBe(false);
    expect(nc.enqueued.find((i) => i.businessView === 'PARENT')).toBeUndefined();

    nc.enqueued.length = 0;
    await adapter.dispatchAfterCommit({
      eventType: 'SAME_TEACHER_MOVE',
      actorAccountId: 'acc_mon_1',
      timeslotIds: ['ts_1'],
      payload: { revokedSubTeacherIds: ['tch_sub'] },
    });
    expect(nc.enqueued.find((i) => i.recipientAccountId === 'acc_tch_sub')?.sendEmail).toBe(true);
    expect(nc.enqueued.find((i) => i.recipientAccountId === 'acc_tch_orig')?.sendEmail).toBe(false);
  });

  it('TEACHER_LEAVE sends email to responsible monitor when <24h and not when >=24h', async () => {
    const runLeave = async (hoursAhead: number) => {
      const nc = createMockNotificationCenter();
      const ts = makeTimeslot({
        lessonStartAt: new Date(NOW.getTime() + hoursAhead * HOUR_MS),
      });
      const adapter = new M4AttendanceNotificationAdapter({
        notificationCenterService: nc.service,
        db: createMockDb(),
        now: () => NOW,
        timeslotMapper: { findByIds: jest.fn(async () => [ts]) } as unknown as TimeslotMapper,
        teacherProfileMapper: {
          findById: jest.fn(async (id: string) => ({
            id,
            accountId: `acc_${id}`,
            monitorProfileId: 'mon_1',
          })),
        } as unknown as TeacherProfileMapper,
        monitorProfileMapper: {
          findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
        } as unknown as MonitorProfileMapper,
        studentProfileMapper: {
          findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
        } as unknown as StudentProfileMapper,
        classStudentMapper: { listByClassId: jest.fn(async () => []) } as unknown as ClassStudentMapper,
        classMapper: { findById: jest.fn(async () => null) } as unknown as ClassMapper,
      });
      await adapter.dispatchAfterCommit({
        eventType: 'TEACHER_LEAVE',
        actorAccountId: 'acc_tch_orig',
        timeslotIds: ['ts_1'],
      });
      return nc.enqueued;
    };

    const under24h = await runLeave(12);
    const monUnder24 = under24h.find((i) => i.recipientAccountId === 'acc_mon_1');
    expect(monUnder24?.cardSurface).toBe('WARNING_YELLOW');
    expect(monUnder24?.sendEmail).toBe(true);
    expect(under24h.find((i) => i.businessView === 'PARENT')).toBeUndefined();

    const over24h = await runLeave(36);
    const monOver24 = over24h.find((i) => i.recipientAccountId === 'acc_mon_1');
    expect(monOver24?.cardSurface).toBe('NEUTRAL');
    expect(monOver24?.sendEmail).toBe(false);
  });

  it('GROUP_PAUSE sends email to bound active parents and in-app to previousTeacherId & monitor (with actor dedup)', async () => {
    const nc = createMockNotificationCenter();
    // After unscheduleToPool, DB timeslots have null lessonDate/slotStartAt/lessonStartAt/originalTeacherId
    const unscheduledTs = makeTimeslot({
      id: 'ts_gp_1',
      slotKind: 'GROUP',
      status: 'UNSCHEDULED',
      classId: 'cls_1',
      studentProfileId: null,
      actualStudentProfileId: null,
      lessonDate: null,
      slotStartAt: null,
      slotEndAt: null,
      lessonStartAt: null,
      lessonEndAt: null,
      originalTeacherId: null,
      currentTeacherId: null,
    });
    const adapter = new M4AttendanceNotificationAdapter({
      notificationCenterService: nc.service,
      db: createMockDb(),
      now: () => NOW,
      timeslotMapper: {
        findByIds: jest.fn(async () => [unscheduledTs]),
      } as unknown as TimeslotMapper,
      teacherProfileMapper: {
        findById: jest.fn(async (id: string) => ({
          id,
          accountId: `acc_${id}`,
          monitorProfileId: 'mon_1',
        })),
      } as unknown as TeacherProfileMapper,
      monitorProfileMapper: {
        findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
      } as unknown as MonitorProfileMapper,
      studentProfileMapper: {
        findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
      } as unknown as StudentProfileMapper,
      classStudentMapper: {
        listByClassId: jest.fn(async () => [
          { studentProfileId: 'stu_a' },
          { studentProfileId: 'stu_b' },
        ]),
      } as unknown as ClassStudentMapper,
      classMapper: {
        findById: jest.fn(async () => ({ id: 'cls_1', monitorProfileId: 'mon_1' })),
      } as unknown as ClassMapper,
    });

    await adapter.dispatchAfterCommit({
      eventType: 'GROUP_PAUSE',
      actorAccountId: 'acc_mon_1',
      timeslotIds: ['ts_gp_1'],
      origOwnerMonitorId: 'mon_1',
      payload: {
        classId: 'cls_1',
        lessonDate: '2026-12-13',
        slotStarts: ['12:00', '12:30'],
        lessonStartAtMs: NOW.getTime() + 2 * HOUR_MS,
        previousTeacherId: 'tch_gp',
        originalTeacherId: 'tch_gp',
        affectedStudentProfileIds: ['stu_a', 'stu_b'],
      },
    });

    // Actor monitor acc_mon_1 is deduplicated
    expect(nc.enqueued.find((i) => i.recipientAccountId === 'acc_mon_1')).toBeUndefined();
    const teacherItem = nc.enqueued.find((i) => i.recipientAccountId === 'acc_tch_gp');
    expect(teacherItem?.businessView).toBe('TEACHER');
    expect(teacherItem?.sendEmail).toBe(false);
    expect(teacherItem?.cardSurface).toBe('URGENT_RED');
    expect(teacherItem?.titleZh).toContain('小班课程已暂停并退回待排');
    expect(teacherItem?.bodyZh).not.toContain('GROUP_PAUSE');
    expect(teacherItem?.bodyEn).not.toContain('GROUP_PAUSE');

    const parentA = nc.enqueued.find((i) => i.recipientAccountId === 'acc_stu_a');
    const parentB = nc.enqueued.find((i) => i.recipientAccountId === 'acc_stu_b');
    expect(parentA?.sendEmail).toBe(true);
    expect(parentB?.sendEmail).toBe(true);
    expect(parentA?.cardSurface).toBe('URGENT_RED');
  });

  it('CHANGE_STUDENT notifies original payer parent (via previousStudentProfileId), claimed new parent, and original teacher with NEUTRAL & sendEmail=false; also emits [跨组紧急驰援] when isCrossGroupRescue', async () => {
    const nc = createMockNotificationCenter();
    const ts = makeTimeslot({
      studentProfileId: 'stu_orig',
      actualStudentProfileId: 'stu_new_unclaimed',
      lessonStartAt: new Date(NOW.getTime() + 1 * HOUR_MS), // <3h, but CHANGE_STUDENT stays NEUTRAL
    });
    const adapter = new M4AttendanceNotificationAdapter({
      notificationCenterService: nc.service,
      db: createMockDb(),
      now: () => NOW,
      timeslotMapper: { findByIds: jest.fn(async () => [ts]) } as unknown as TimeslotMapper,
      teacherProfileMapper: {
        findById: jest.fn(async (id: string) => ({
          id,
          accountId: `acc_${id}`,
          monitorProfileId: 'mon_owner',
        })),
      } as unknown as TeacherProfileMapper,
      monitorProfileMapper: {
        findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
      } as unknown as MonitorProfileMapper,
      studentProfileMapper: {
        findById: jest.fn(async (id: string) => ({
          id,
          accountId: id === 'stu_new_unclaimed' ? null : `acc_${id}`,
        })),
      } as unknown as StudentProfileMapper,
      classStudentMapper: { listByClassId: jest.fn(async () => []) } as unknown as ClassStudentMapper,
      classMapper: { findById: jest.fn(async () => null) } as unknown as ClassMapper,
    });

    await adapter.dispatchAfterCommit({
      eventType: 'CHANGE_STUDENT',
      actorAccountId: 'acc_mon_actor',
      timeslotIds: ['ts_1'],
      isCrossGroupRescue: true,
      origOwnerMonitorId: 'mon_owner',
      payload: {
        previousStudentProfileId: 'stu_orig',
        actualStudentProfileId: 'stu_new_unclaimed',
        isCrossFamily: true,
      },
    });

    const origParent = nc.enqueued.find((i) => i.recipientAccountId === 'acc_stu_orig');
    expect(origParent?.cardSurface).toBe('NEUTRAL');
    expect(origParent?.sendEmail).toBe(false);
    expect(origParent?.titleZh).toBe('跨家庭更换学员知会');

    // Unclaimed trial student has accountId=null -> no parent notification
    expect(nc.enqueued.filter((i) => i.businessView === 'PARENT')).toHaveLength(1);

    const teacherItem = nc.enqueued.find((i) => i.recipientAccountId === 'acc_tch_orig');
    expect(teacherItem?.cardSurface).toBe('NEUTRAL');
    expect(teacherItem?.sendEmail).toBe(false);

    const rescueMonitor = nc.enqueued.find((i) => i.recipientAccountId === 'acc_mon_owner');
    expect(rescueMonitor?.cardSurface).toBe('NEUTRAL');
    expect(rescueMonitor?.sendEmail).toBe(false);
    expect(rescueMonitor?.titleZh).toContain('[跨组紧急驰援]');
  });

  it('SAME_TEACHER_MOVE with EntityDisplayCacheService resolves old/new slots, strips petName from teacher/monitor, and preserves petName for 1v1 parent', async () => {
    const nc = createMockNotificationCenter();
    const ts = makeTimeslot({
      id: 'ts_move_1',
      slotKind: 'ONE_ON_ONE',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      studentProfileId: 'stu_1',
      lessonDate: '2026-12-21',
      slotStartAt: '15:00',
      slotEndAt: '15:30',
      lessonStartAt: new Date(NOW.getTime() + 48 * HOUR_MS),
    });

    const teacherProfileMapper = {
      findById: jest.fn(async (id: string) => ({
        id,
        accountId: 'acc_tch_1',
        displayName: 'Teacher Mia',
        monitorProfileId: 'mon_1',
      })),
      findByIds: jest.fn(async () =>
        new Map([['tch_1', { id: 'tch_1', accountId: 'acc_tch_1', displayName: 'Teacher Mia' }]])
      ),
    } as unknown as TeacherProfileMapper;

    const studentProfileMapper = {
      findById: jest.fn(async (id: string) => ({
        id,
        accountId: 'acc_parent_1',
        englishName: 'Leo',
        nickname: 'Leo',
        realName: '小狮子',
      })),
      findByIds: jest.fn(async () =>
        new Map([
          [
            'stu_1',
            {
              id: 'stu_1',
              accountId: 'acc_parent_1',
              nickname: 'Leo',
              realName: '小狮子',
              status: 'ACTIVE',
              archiveReasonType: null,
            },
          ],
        ])
      ),
    } as unknown as StudentProfileMapper;

    const entityDisplayCacheService = new EntityDisplayCacheService({
      teacherProfileMapper,
      studentProfileMapper,
    });

    const adapter = new M4AttendanceNotificationAdapter({
      notificationCenterService: nc.service,
      db: createMockDb(),
      now: () => NOW,
      entityDisplayCacheService,
      timeslotMapper: { findByIds: jest.fn(async () => [ts]) } as unknown as TimeslotMapper,
      teacherProfileMapper,
      monitorProfileMapper: {
        findById: jest.fn(async () => ({ id: 'mon_1', accountId: 'acc_mon_1' })),
      } as unknown as MonitorProfileMapper,
      studentProfileMapper,
      classStudentMapper: { listByClassId: jest.fn(async () => []) } as unknown as ClassStudentMapper,
      classMapper: { findById: jest.fn(async () => null) } as unknown as ClassMapper,
      learningProgressMapper: {
        listActiveByTarget: jest.fn(async () => []),
      } as unknown as LearningProgressMapper,
    });

    await adapter.dispatchAfterCommit({
      eventType: 'SAME_TEACHER_MOVE',
      actorAccountId: 'acc_admin',
      timeslotIds: ['ts_move_1'],
      payload: {
        oldSlot: { lessonDate: '2026-12-20', startAt: '14:00', endAt: '14:30' },
        newSlot: { lessonDate: '2026-12-21', startAt: '15:00', endAt: '15:30' },
      },
    });

    const teacherItem = nc.enqueued.find((i) => i.businessView === 'TEACHER');
    const monitorItem = nc.enqueued.find((i) => i.businessView === 'MONITOR');
    const parentItem = nc.enqueued.find((i) => i.businessView === 'PARENT');

    expect(teacherItem?.bodyZh).toContain('Teacher Mia');
    expect(teacherItem?.bodyZh).toContain('2026-12-20');
    expect(teacherItem?.bodyZh).toContain('2026-12-21');
    expect(teacherItem?.bodyZh).not.toContain('SAME_TEACHER_MOVE');
    expect(teacherItem?.bodyZh).not.toContain('小狮子');
    expect(monitorItem?.bodyZh).not.toContain('小狮子');
    expect(parentItem?.bodyZh).toContain('小狮子');
  });

  it('SchedulingNotificationAdapter (AC-3D-24) sends [跨组临时代约知会] NEUTRAL card with actor name, student English name, and slot summary when crossGroup=true', async () => {
    const nc = createMockNotificationCenter();
    const adapter = new SchedulingNotificationAdapter({
      notificationCenterService: nc.service,
      db: createMockDb(),
      teacherProfileMapper: {
        findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
      } as unknown as TeacherProfileMapper,
      monitorProfileMapper: {
        findById: jest.fn(async (id: string) => ({ id, accountId: `acc_${id}` })),
      } as unknown as MonitorProfileMapper,
      studentProfileMapper: {
        findById: jest.fn(async (id: string) => ({
          id,
          englishName: 'AliceZ12',
          nickname: '小爱',
          accountId: 'acc_par_1',
        })),
      } as unknown as StudentProfileMapper,
      classStudentMapper: { listByClassId: jest.fn(async () => []) } as unknown as ClassStudentMapper,
      courseOrderMapper: { findById: jest.fn(async () => null) } as unknown as CourseOrderMapper,
    });

    await adapter.notifyBatchScheduled({
      teacherId: 'tch_target',
      batchId: 'bat_99',
      mode: 'ONE_ON_ONE_TEMP',
      scheduledCount: 2,
      crossGroup: true,
      targetMonitorProfileId: 'mon_target',
      actorAccountId: 'acc_mon_actor',
      actorName: 'MonitorBob',
      studentProfileId: 'stu_1',
      slotSummary: '2026-12-13 14:00-15:00',
      firstLessonStartAtMs: Date.now() + 60 * 60 * 1000, // <3h -> teacher URGENT_RED, monitor stays NEUTRAL
    });

    const teacherItem = nc.enqueued.find((i) => i.recipientAccountId === 'acc_tch_target');
    expect(teacherItem?.cardSurface).toBe('URGENT_RED');
    expect(teacherItem?.sendEmail).toBe(true);

    const monitorItem = nc.enqueued.find((i) => i.recipientAccountId === 'acc_mon_target');
    expect(monitorItem?.cardSurface).toBe('NEUTRAL');
    expect(monitorItem?.sendEmail).toBe(false);
    expect(monitorItem?.titleZh).toBe('跨组临时代约知会');
    expect(monitorItem?.bodyZh).toContain('MonitorBob');
    expect(monitorItem?.bodyZh).toContain('AliceZ12');
    expect(monitorItem?.bodyZh).toContain('2026-12-13');
    expect(monitorItem?.bodyZh).toContain('14:00-15:00');
    expect(monitorItem?.bodyZh).not.toContain('batch_cg');
    expect(monitorItem?.bodyEn).not.toContain('TEMP_1V1');
  });
});
