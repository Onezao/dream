/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import type {
  ClassMapper,
  ClassStudentMapper,
  CourseOrderMapper,
  MonitorProfileMapper,
  NotificationCenterService,
  NotificationDispatchItem,
  PreparedDispatchHandle,
  StudentProfileMapper,
  TeacherProfileMapper,
} from '@topeetop/dream-core';
import {
  SchedulingNotificationAdapter,
  resolveTimeWindowCardSurface,
} from '../../src/adapters/schedulingNotification.adapter.js';

const txClient = { query: jest.fn() } as unknown as PoolClient;

function buildDb(): { db: DatabaseService; executeTx: jest.Mock } {
  const executeTx = jest.fn(async (fn: (client: PoolClient) => Promise<unknown>) => fn(txClient));
  return { db: { executeTx } as unknown as DatabaseService, executeTx };
}

function buildHandle(ids: string[] = ['ntf_1']): PreparedDispatchHandle {
  return {
    notificationIds: ids,
    recipientAccountIds: [],
    emailPayloads: [],
    flushed: false,
  };
}

function buildNotificationService(handle = buildHandle()) {
  return {
    isReady: jest.fn().mockReturnValue(true),
    enqueueInTx: jest.fn().mockResolvedValue(handle),
    flushPostCommit: jest.fn().mockResolvedValue(undefined),
  };
}

describe('resolveTimeWindowCardSurface', () => {
  const nowMs = Date.UTC(2026, 11, 13, 10, 0, 0);

  it('returns URGENT_RED when first lesson starts in less than 3 hours', () => {
    expect(resolveTimeWindowCardSurface(nowMs + 2 * 60 * 60 * 1000, nowMs)).toBe('URGENT_RED');
    expect(resolveTimeWindowCardSurface(nowMs - 10 * 60 * 1000, nowMs)).toBe('URGENT_RED');
  });

  it('returns WARNING_YELLOW when first lesson starts between 3 hours and 24 hours', () => {
    expect(resolveTimeWindowCardSurface(nowMs + 3 * 60 * 60 * 1000, nowMs)).toBe('WARNING_YELLOW');
    expect(resolveTimeWindowCardSurface(nowMs + 12 * 60 * 60 * 1000, nowMs)).toBe('WARNING_YELLOW');
  });

  it('returns NEUTRAL when first lesson starts in >= 24 hours or is null/undefined', () => {
    expect(resolveTimeWindowCardSurface(nowMs + 24 * 60 * 60 * 1000, nowMs)).toBe('NEUTRAL');
    expect(resolveTimeWindowCardSurface(nowMs + 48 * 60 * 60 * 1000, nowMs)).toBe('NEUTRAL');
    expect(resolveTimeWindowCardSurface(null, nowMs)).toBe('NEUTRAL');
    expect(resolveTimeWindowCardSurface(undefined, nowMs)).toBe('NEUTRAL');
  });
});

describe('SchedulingNotificationAdapter (M3D-3)', () => {
  it('notifyBatchScheduled: sends teacher email with time-window surface, skips cross-group self-notification, notifies GROUP_MAKEUP active parents, and notifies replacedRenewalOrderId parent + holder', async () => {
    const notificationService = buildNotificationService();
    const { db } = buildDb();
    const firstLessonStartAtMs = Date.now() + 2 * 60 * 60 * 1000;

    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'tch_1',
        accountId: 'acc_teacher',
      }),
    };
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'mon_actor',
        accountId: 'acc_actor',
      }),
    };
    const classStudentMapper = {
      listByClassId: jest.fn().mockResolvedValue([
        { studentProfileId: 'stu_1', status: 'ACTIVE' },
        { studentProfileId: 'stu_2', status: 'ACTIVE' },
        { studentProfileId: 'stu_3', status: 'ACTIVE' },
      ]),
    };
    const studentProfileMapper = {
      findByIds: jest.fn().mockResolvedValue(
        new Map([
          ['stu_1', { id: 'stu_1', accountId: 'acc_parent_1', englishName: 'Alice', nickname: 'Ali' }],
          ['stu_2', { id: 'stu_2', accountId: 'acc_parent_1', englishName: 'Bob', nickname: 'Bob' }],
          ['stu_3', { id: 'stu_3', accountId: null, englishName: 'Charlie', nickname: 'Char' }],
        ])
      ),
    };
    const courseOrderMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'ord_ren_1',
        parentAccountId: 'acc_ren_parent',
        holderAccountId: 'acc_ren_holder',
      }),
    };

    const adapter = new SchedulingNotificationAdapter({
      notificationCenterService: notificationService as unknown as NotificationCenterService,
      db,
      teacherProfileMapper: teacherProfileMapper as unknown as TeacherProfileMapper,
      monitorProfileMapper: monitorProfileMapper as unknown as MonitorProfileMapper,
      classStudentMapper: classStudentMapper as unknown as ClassStudentMapper,
      studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
      courseOrderMapper: courseOrderMapper as unknown as CourseOrderMapper,
    });

    await adapter.notifyBatchScheduled({
      teacherId: 'tch_1',
      batchId: 'batch_makeup_1',
      mode: 'GROUP_MAKEUP',
      scheduledCount: 2,
      crossGroup: true,
      targetMonitorProfileId: 'mon_actor',
      actorAccountId: 'acc_actor',
      classId: 'cls_1',
      replacedRenewalOrderId: 'ord_ren_1',
      firstLessonStartAtMs,
    });

    expect(classStudentMapper.listByClassId).toHaveBeenCalledWith('cls_1', ['ACTIVE']);
    expect(courseOrderMapper.findById).toHaveBeenCalledWith('ord_ren_1');

    const [, items] = notificationService.enqueueInTx.mock.calls[0] as [
      PoolClient,
      NotificationDispatchItem[],
    ];

    // Cross-group monitor acc_actor is excluded (no self-notification).
    expect(items.some((item) => item.recipientAccountId === 'acc_actor')).toBe(false);

    // Teacher gets URGENT_RED + sendEmail: true
    const teacherItem = items.find((item) => item.recipientAccountId === 'acc_teacher');
    expect(teacherItem).toMatchObject({
      businessView: 'TEACHER',
      cardSurface: 'URGENT_RED',
      sendEmail: true,
    });

    // Active class parents deduplicated (stu_1 and stu_2 share acc_parent_1, stu_3 unbound)
    const makeupParentItems = items.filter(
      (item) => item.recipientAccountId === 'acc_parent_1'
    );
    expect(makeupParentItems).toHaveLength(1);
    expect(makeupParentItems[0]).toMatchObject({
      businessView: 'PARENT',
      cardSurface: 'NEUTRAL',
      sendEmail: false,
    });

    // Replaced renewal order parent + holder get WARNING_YELLOW, sendEmail: false
    const renParentItem = items.find((item) => item.recipientAccountId === 'acc_ren_parent');
    expect(renParentItem).toMatchObject({
      businessView: 'PARENT',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      targetEntityType: 'COURSE_ORDER',
      targetEntityId: 'ord_ren_1',
    });

    const renHolderItem = items.find((item) => item.recipientAccountId === 'acc_ren_holder');
    expect(renHolderItem).toMatchObject({
      businessView: 'MONITOR',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
      targetEntityType: 'COURSE_ORDER',
      targetEntityId: 'ord_ren_1',
    });
  });

  it('notifyScheduleConflicts: excludes actorAccountId, sends monitor card with English names, slot details, and time-window surface, plus NEUTRAL notice to parents', async () => {
    const notificationService = buildNotificationService();
    const { db } = buildDb();
    const firstLessonStartAtMs = Date.now() + 5 * 60 * 60 * 1000;

    const monitorProfileMapper = {
      findById: jest.fn(async (id: string) => {
        if (id === 'mon_actor') return { id: 'mon_actor', accountId: 'acc_actor' };
        if (id === 'mon_other') return { id: 'mon_other', accountId: 'acc_mon_other' };
        return null;
      }),
    };
    const studentProfileMapper = {
      findByIds: jest.fn().mockResolvedValue(
        new Map([
          ['stu_1', { id: 'stu_1', accountId: 'acc_p1', englishName: 'Alice', nickname: 'Ali' }],
          ['stu_2', { id: 'stu_2', accountId: 'acc_p1', englishName: '', nickname: 'Bobby' }],
        ])
      ),
    };

    const adapter = new SchedulingNotificationAdapter({
      notificationCenterService: notificationService as unknown as NotificationCenterService,
      db,
      monitorProfileMapper: monitorProfileMapper as unknown as MonitorProfileMapper,
      studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
    });

    await adapter.notifyScheduleConflicts({
      classId: 'cls_1',
      batchId: 'batch_conf_1',
      actorAccountId: 'acc_actor',
      conflicts: [
        {
          studentProfileId: 'stu_1',
          conflictType: '1V1',
          lessonDate: '2026-12-20',
          slotStartAt: '19:00',
        },
        {
          studentProfileId: 'stu_2',
          conflictType: 'HOLD',
          lessonDate: '2026-12-27',
          slotStartAt: '19:00',
        },
      ],
      notifyMonitorProfileIds: ['mon_actor', 'mon_other'],
      firstLessonStartAtMs,
    });

    const [, items] = notificationService.enqueueInTx.mock.calls[0] as [
      PoolClient,
      NotificationDispatchItem[],
    ];

    expect(items.some((item) => item.recipientAccountId === 'acc_actor')).toBe(false);

    const monitorItem = items.find((item) => item.recipientAccountId === 'acc_mon_other');
    expect(monitorItem).toMatchObject({
      businessView: 'MONITOR',
      controlledTag: 'SCHEDULE_CONFLICT',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: false,
    });
    expect(monitorItem?.bodyEn).toContain('Alice');
    expect(monitorItem?.bodyEn).toContain('Bobby');
    expect(monitorItem?.bodyEn).toContain('2026-12-20 19:00');
    expect(monitorItem?.bodyEn).toContain('2026-12-27 19:00');
    expect(monitorItem?.bodyEn).not.toContain('batch_conf_1');
    expect(monitorItem?.bodyEn).not.toContain('cls_1');
    expect(monitorItem?.bodyZh).not.toContain('batch_conf_1');
    expect(monitorItem?.bodyZh).not.toContain('cls_1');

    // Parent notice deduplicated by parentAccountId
    const parentItems = items.filter((item) => item.businessView === 'PARENT');
    expect(parentItems).toHaveLength(1);
    expect(parentItems[0]).toMatchObject({
      recipientAccountId: 'acc_p1',
      controlledTag: 'SCHEDULE_CONFLICT',
      cardSurface: 'NEUTRAL',
      sendEmail: false,
    });
    expect(parentItems[0].bodyEn).toContain('Alice');
    expect(parentItems[0].bodyEn).toContain('2026-12-20 19:00');
    expect(parentItems[0].bodyEn).not.toContain('batch_conf_1');
    expect(parentItems[0].bodyEn).not.toContain('cls_1');
  });

  it('notifyScheduleConflicts: isolates each parent to only their own child conflict details', async () => {
    const notificationService = buildNotificationService();
    const { db } = buildDb();
    const studentProfileMapper = {
      findByIds: jest.fn().mockResolvedValue(
        new Map([
          ['stu_1', { id: 'stu_1', accountId: 'acc_p1', englishName: 'Alice', nickname: 'Ali' }],
          ['stu_2', { id: 'stu_2', accountId: 'acc_p2', englishName: 'Bobby', nickname: 'Bob' }],
        ])
      ),
    };
    const classMapper = {
      findById: jest.fn().mockResolvedValue({ id: 'cls_1', name: 'Phonics Starters' }),
    };

    const adapter = new SchedulingNotificationAdapter({
      notificationCenterService: notificationService as unknown as NotificationCenterService,
      db,
      studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
      classMapper: classMapper as unknown as ClassMapper,
    });

    await adapter.notifyScheduleConflicts({
      classId: 'cls_1',
      batchId: 'batch_conf_iso',
      actorAccountId: 'acc_actor',
      conflicts: [
        { studentProfileId: 'stu_1', conflictType: '1V1', lessonDate: '2026-12-20', slotStartAt: '19:00' },
        { studentProfileId: 'stu_2', conflictType: 'HOLD', lessonDate: '2026-12-27', slotStartAt: '20:00' },
      ],
      notifyMonitorProfileIds: [],
    });

    const [, items] = notificationService.enqueueInTx.mock.calls[0] as [
      PoolClient,
      NotificationDispatchItem[],
    ];
    const p1 = items.find((item) => item.recipientAccountId === 'acc_p1');
    const p2 = items.find((item) => item.recipientAccountId === 'acc_p2');
    expect(p1?.bodyEn).toContain('Alice');
    expect(p1?.bodyEn).toContain('Phonics Starters');
    expect(p1?.bodyEn).not.toContain('Bobby');
    expect(p1?.bodyEn).not.toContain('2026-12-27');
    expect(p2?.bodyEn).toContain('Bobby');
    expect(p2?.bodyEn).not.toContain('Alice');
    expect(p2?.bodyEn).not.toContain('2026-12-20');
  });

  it('notifyBatchUnscheduled: sends teacher URGENT_RED email, deduplicated group parents without classmate info, and cross-group neutral monitor notice', async () => {
    const notificationService = buildNotificationService();
    const { db } = buildDb();
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'tch_1',
        accountId: 'acc_teacher',
        displayName: 'Teacher Kate',
      }),
    };
    const monitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'mon_target',
        accountId: 'acc_target_mon',
      }),
    };
    const classMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'cls_1',
        name: 'Phonics Starters',
      }),
    };
    const classStudentMapper = {
      listByClassId: jest.fn().mockResolvedValue([
        { studentProfileId: 'stu_1', status: 'ACTIVE' },
        { studentProfileId: 'stu_2', status: 'ACTIVE' },
        { studentProfileId: 'stu_3', status: 'ACTIVE' },
      ]),
    };
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(null),
      findByIds: jest.fn().mockResolvedValue(
        new Map([
          ['stu_1', { id: 'stu_1', accountId: 'acc_parent_1', englishName: 'Alice' }],
          ['stu_2', { id: 'stu_2', accountId: 'acc_parent_1', englishName: 'Bob' }],
          ['stu_3', { id: 'stu_3', accountId: 'acc_parent_2', englishName: 'Charlie' }],
        ])
      ),
    };

    const adapter = new SchedulingNotificationAdapter({
      notificationCenterService: notificationService as unknown as NotificationCenterService,
      db,
      teacherProfileMapper: teacherProfileMapper as unknown as TeacherProfileMapper,
      monitorProfileMapper: monitorProfileMapper as unknown as MonitorProfileMapper,
      classMapper: classMapper as unknown as ClassMapper,
      classStudentMapper: classStudentMapper as unknown as ClassStudentMapper,
      studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
    });

    await adapter.notifyBatchUnscheduled({
      batchId: 'bat_00000001',
      batchMode: 'GROUP_4W',
      teacherId: 'tch_1',
      studentProfileId: null,
      classId: 'cls_1',
      actorAccountId: 'acc_actor_mon',
      actorName: 'Actor Monitor',
      crossGroup: true,
      targetMonitorProfileId: 'mon_target',
      undoneCount: 4,
      skippedCount: 0,
      undoneSlots: [
        { lessonDate: '2026-12-28', slotStartAt: '19:00', slotEndAt: '19:30' },
        { lessonDate: '2027-01-04', slotStartAt: '19:00', slotEndAt: '19:30' },
      ],
      hadUnder3h: true,
      firstLessonStartAtMs: Date.now() + 2 * 60 * 60 * 1000,
    });

    expect(notificationService.enqueueInTx).toHaveBeenCalledTimes(1);
    expect(notificationService.flushPostCommit).toHaveBeenCalledTimes(1);
    const [, items] = notificationService.enqueueInTx.mock.calls[0] as [
      PoolClient,
      NotificationDispatchItem[],
    ];
    expect(items).toHaveLength(4);

    const teacherItem = items.find((item) => item.recipientAccountId === 'acc_teacher');
    expect(teacherItem).toMatchObject({
      businessView: 'TEACHER',
      controlledTag: 'LESSON_CHANGE',
      cardSurface: 'URGENT_RED',
      sendEmail: true,
      targetEntityType: 'SCHEDULE_BATCH',
      targetEntityId: 'bat_00000001',
    });

    const parentItems = items.filter((item) => item.businessView === 'PARENT');
    expect(parentItems.map((item) => item.recipientAccountId).sort()).toEqual([
      'acc_parent_1',
      'acc_parent_2',
    ]);
    for (const parentItem of parentItems) {
      expect(parentItem).toMatchObject({
        controlledTag: 'LESSON_CHANGE',
        cardSurface: 'NEUTRAL',
        sendEmail: false,
      });
      expect(parentItem.bodyEn).not.toContain('Alice');
      expect(parentItem.bodyEn).not.toContain('Bob');
      expect(parentItem.bodyEn).not.toContain('Charlie');
    }

    const monitorItem = items.find((item) => item.recipientAccountId === 'acc_target_mon');
    expect(monitorItem).toMatchObject({
      businessView: 'MONITOR',
      controlledTag: 'LESSON_CHANGE',
      cardSurface: 'NEUTRAL',
      sendEmail: false,
    });
  });

  it('notifyBatchUnscheduled: sends 1v1 parent alert without email and skips actor & empty undoneCount', async () => {
    const notificationService = buildNotificationService();
    const { db } = buildDb();
    const teacherProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'tch_1',
        accountId: 'acc_teacher',
        displayName: 'Teacher Kate',
      }),
    };
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'stu_1',
        accountId: 'acc_parent_1',
        englishName: 'Alice',
      }),
    };

    const adapter = new SchedulingNotificationAdapter({
      notificationCenterService: notificationService as unknown as NotificationCenterService,
      db,
      teacherProfileMapper: teacherProfileMapper as unknown as TeacherProfileMapper,
      studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
    });

    await adapter.notifyBatchUnscheduled({
      batchId: 'bat_00000002',
      batchMode: 'FIXED_4W',
      teacherId: 'tch_1',
      studentProfileId: 'stu_1',
      classId: null,
      actorAccountId: 'acc_teacher',
      actorName: 'Teacher Kate',
      crossGroup: false,
      targetMonitorProfileId: null,
      undoneCount: 2,
      skippedCount: 1,
      undoneSlots: [{ lessonDate: '2026-12-28', slotStartAt: '19:00', slotEndAt: '19:30' }],
      hadUnder3h: false,
      firstLessonStartAtMs: Date.now() + 48 * 60 * 60 * 1000,
    });

    const [, items] = notificationService.enqueueInTx.mock.calls[0] as [
      PoolClient,
      NotificationDispatchItem[],
    ];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'acc_parent_1',
      businessView: 'PARENT',
      controlledTag: 'LESSON_CHANGE',
      cardSurface: 'NEUTRAL',
      sendEmail: false,
    });

    notificationService.enqueueInTx.mockClear();
    await adapter.notifyBatchUnscheduled({
      batchId: 'bat_00000003',
      batchMode: 'FIXED_4W',
      teacherId: 'tch_1',
      studentProfileId: 'stu_1',
      classId: null,
      actorAccountId: 'acc_actor_mon',
      actorName: 'Actor Monitor',
      crossGroup: false,
      targetMonitorProfileId: null,
      undoneCount: 0,
      skippedCount: 2,
      undoneSlots: [],
      hadUnder3h: false,
      firstLessonStartAtMs: null,
    });
    expect(notificationService.enqueueInTx).not.toHaveBeenCalled();
  });
});
