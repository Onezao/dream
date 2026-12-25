/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import type { PoolClient } from 'pg';
import type { ScheduleBatchTaskRecord } from '../../src/db/ScheduleBatchTaskMapper.js';
import type { TimeslotRecord } from '../../src/modules/orders/orders.types.js';
import {
  CalendarGridService,
  compactCalendarWeekGrid,
  evaluateBatchUndoSlots,
  hydrateCalendarWeekGrid,
  SchedulingEngineService,
  type CalendarWeekGridDto,
  type LatestUndoableFixedBatchDto,
} from '../../src/modules/scheduling/index.js';
import { renderNotificationTemplate } from '../../src/modules/notification/templates/template.renderer.js';

const NOW_MS = Date.parse('2026-12-24T12:00:00.000Z');
const FUTURE_START = new Date('2026-12-28T11:00:00.000Z'); // 19:00 UTC+8
const FUTURE_END = new Date('2026-12-28T11:30:00.000Z');
const UNDER_3H_START = new Date(NOW_MS + 2 * 3_600_000);
const UNDER_3H_END = new Date(NOW_MS + 2.5 * 3_600_000);

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts_00000001',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord_00000001',
    studentProfileId: 'stu_00000001',
    classId: null,
    holderAccountId: 'acc_mon00001',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: 'FIXED',
    cancelledReason: null,
    lessonDate: '2026-12-28',
    slotStartAt: '19:00',
    slotEndAt: '19:30',
    lessonStartAt: FUTURE_START,
    lessonEndAt: FUTURE_END,
    originalTeacherId: 'tch_00000001',
    currentTeacherId: 'tch_00000001',
    actualStudentProfileId: null,
    leaveState: 'NONE',
    scheduleBatchId: 'bch_00000001',
    completedAt: null,
    transferNote: null,
    handoverTransferOrderId: null,
    createdAt: new Date(NOW_MS - 3_600_000),
    updatedAt: new Date(NOW_MS - 3_600_000),
    ...overrides,
  };
}

function makeBatch(overrides: Partial<ScheduleBatchTaskRecord> = {}): ScheduleBatchTaskRecord {
  return {
    id: 'bch_00000001',
    idempotencyKey: 'idem_00000001',
    batchMode: 'FIXED_4W',
    operatorId: 'acc_mon00001',
    operatorRole: 'MONITOR',
    teacherId: 'tch_00000001',
    studentProfileId: 'stu_00000001',
    classId: null,
    priceTierPoints: 100,
    scheduledCount: 1,
    remainingUnscheduledCount: 0,
    replacedRenewalOrderId: null,
    preScheduledOrderId: null,
    slotSnapshotsJson: [
      {
        timeslotId: 'ts_00000001',
        lessonDate: '2026-12-28',
        slotStartAt: '19:00',
        slotEndAt: '19:30',
      },
    ],
    createdAt: new Date(NOW_MS - 3_600_000), // 1h ago
    ...overrides,
  };
}

function buildEngineHarness(options: {
  batch: ScheduleBatchTaskRecord | null;
  timeslots: TimeslotRecord[];
  activeSubIds?: Set<string>;
  teacherMonitorProfileId?: string | null;
  classMonitorProfileId?: string | null;
  notifyError?: Error;
}) {
  const mockClient = {} as PoolClient;
  const db = {
    executeTx: jest.fn(async (fn: (client: PoolClient) => Promise<unknown>) => fn(mockClient)),
  };
  const scheduleBatchTaskMapper = {
    findById: jest.fn(async () => options.batch),
  };
  const timeslotMapper = {
    findByScheduleBatchIdForUpdate: jest.fn(async () => options.timeslots),
    unscheduleToPool: jest.fn(async (id: string) => {
      const found = options.timeslots.find((t) => t.id === id);
      return found ? { ...found, status: 'UNSCHEDULED' as const } : null;
    }),
  };
  const occupancyMapper = {
    deleteByTimeslotIds: jest.fn(async () => options.timeslots.length),
  };
  const substitutionTicketMapper = {
    findActiveByTimeslotIdForUpdate: jest.fn(async (id: string) =>
      options.activeSubIds?.has(id) ? { id: `sub_${id}`, status: 'ASSIGNED' } : null
    ),
  };
  const entityStateLogMapper = {
    append: jest.fn(async () => undefined),
  };
  const operationRecordMapper = {
    append: jest.fn(async () => undefined),
  };
  const classMapper = {
    findByIdForShare: jest.fn(async () =>
      options.classMonitorProfileId !== undefined
        ? { id: 'cls_00000001', monitorProfileId: options.classMonitorProfileId }
        : null
    ),
  };
  const classSchedulePort = {
    syncFirstScheduledAt: jest.fn(async () => null),
  };
  const teacherOwnershipPort = {
    getTeacherOwnership: jest.fn(async () => ({
      teacherId: 'tch_00000001',
      monitorProfileId:
        options.teacherMonitorProfileId === undefined
          ? 'mon_00000001'
          : options.teacherMonitorProfileId,
    })),
  };
  const notificationPort = {
    notifyBatchScheduled: jest.fn(async () => undefined),
    notifyScheduleConflicts: jest.fn(async () => undefined),
    notifyBatchUnscheduled: jest.fn(async () => {
      if (options.notifyError) {
        throw options.notifyError;
      }
    }),
  };

  const service = new SchedulingEngineService({
    db: db as never,
    scheduleBatchTaskMapper: scheduleBatchTaskMapper as never,
    timeslotMapper: timeslotMapper as never,
    occupancyMapper: occupancyMapper as never,
    substitutionTicketMapper: substitutionTicketMapper as never,
    entityStateLogMapper: entityStateLogMapper as never,
    operationRecordMapper: operationRecordMapper as never,
    classMapper: classMapper as never,
    classSchedulePort: classSchedulePort as never,
    teacherOwnershipPort: teacherOwnershipPort as never,
    notificationPort: notificationPort as never,
    now: () => NOW_MS,
  });

  return {
    service,
    timeslotMapper,
    occupancyMapper,
    entityStateLogMapper,
    operationRecordMapper,
    classSchedulePort,
    notificationPort,
  };
}

describe('M3D Batch Undo & Fixed Rollback', () => {
  it('evaluates all 5 drift guards including actualStudentProfileId swap', () => {
    const batch = makeBatch({
      slotSnapshotsJson: [
        { timeslotId: 'ts_ok', lessonDate: '2026-12-28', slotStartAt: '19:00', slotEndAt: '19:30' },
        { timeslotId: 'ts_completed', lessonDate: '2026-12-28', slotStartAt: '19:00', slotEndAt: '19:30' },
        { timeslotId: 'ts_past', lessonDate: '2026-12-24', slotStartAt: '10:00', slotEndAt: '10:30' },
        { timeslotId: 'ts_sub', lessonDate: '2026-12-28', slotStartAt: '19:00', slotEndAt: '19:30' },
        { timeslotId: 'ts_moved', lessonDate: '2026-12-28', slotStartAt: '19:00', slotEndAt: '19:30' },
        { timeslotId: 'ts_swapped', lessonDate: '2026-12-28', slotStartAt: '19:00', slotEndAt: '19:30' },
      ],
    });

    const result = evaluateBatchUndoSlots({
      batch,
      timeslots: [
        makeTimeslot({ id: 'ts_ok' }),
        makeTimeslot({ id: 'ts_completed', status: 'COMPLETED' }),
        makeTimeslot({
          id: 'ts_past',
          lessonDate: '2026-12-24',
          slotStartAt: '10:00',
          lessonStartAt: new Date(NOW_MS - 60_000),
        }),
        makeTimeslot({ id: 'ts_sub' }),
        makeTimeslot({ id: 'ts_moved', slotStartAt: '20:00', slotEndAt: '20:30' }),
        makeTimeslot({
          id: 'ts_swapped',
          studentProfileId: 'stu_00000001',
          actualStudentProfileId: 'stu_99999999',
        }),
      ],
      activeSubTimeslotIds: new Set(['ts_sub']),
      nowMs: NOW_MS,
    });

    expect(result.undoable.map((t) => t.id)).toEqual(['ts_ok']);
    expect(result.skippedReasons).toEqual([
      { timeslotId: 'ts_completed', reason: 'NOT_SCHEDULED' },
      { timeslotId: 'ts_past', reason: 'STARTED_OR_PAST' },
      { timeslotId: 'ts_sub', reason: 'ACTIVE_SUBSTITUTION' },
      { timeslotId: 'ts_moved', reason: 'MOVED' },
      { timeslotId: 'ts_swapped', reason: 'STUDENT_CHANGED' },
    ]);
  });

  it('rejects QUICK_BOOK_ORDER with 409 BATCH_MODE_NOT_UNDOABLE', async () => {
    const { service } = buildEngineHarness({
      batch: makeBatch({ batchMode: 'QUICK_BOOK_ORDER' }),
      timeslots: [makeTimeslot()],
    });

    await expect(
      service.undoSchedulingBatch('bch_00000001', {}, {
        accountId: 'acc_mon00001',
        role: 'MONITOR',
        monitorProfileId: 'mon_00000001',
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'BATCH_MODE_NOT_UNDOABLE' });
  });

  it('rejects non-monitor/non-admin roles and missing batches', async () => {
    const { service } = buildEngineHarness({
      batch: null,
      timeslots: [],
    });

    await expect(
      service.undoSchedulingBatch('bch_00000001', {}, {
        accountId: 'acc_par00001',
        role: 'PARENT',
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

    await expect(
      service.undoSchedulingBatch('bch_00000001', {}, {
        accountId: 'acc_adm00001',
        role: 'ADMIN',
      })
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'SCHEDULE_BATCH_NOT_FOUND' });
  });

  it('enforces tiered windows: owner 24h vs cross-group original operator 15m vs 403', async () => {
    // Owner monitor at 23h -> allowed
    const ownerOk = buildEngineHarness({
      batch: makeBatch({ createdAt: new Date(NOW_MS - 23 * 3_600_000) }),
      timeslots: [makeTimeslot()],
      teacherMonitorProfileId: 'mon_00000001',
    });
    const res1 = await ownerOk.service.undoSchedulingBatch('bch_00000001', {}, {
      accountId: 'acc_mon00001',
      role: 'MONITOR',
      monitorProfileId: 'mon_00000001',
    });
    expect(res1.undoneCount).toBe(1);

    // Owner monitor at 25h -> expired
    const ownerExpired = buildEngineHarness({
      batch: makeBatch({ createdAt: new Date(NOW_MS - 25 * 3_600_000) }),
      timeslots: [makeTimeslot()],
      teacherMonitorProfileId: 'mon_00000001',
    });
    await expect(
      ownerExpired.service.undoSchedulingBatch('bch_00000001', {}, {
        accountId: 'acc_mon00001',
        role: 'MONITOR',
        monitorProfileId: 'mon_00000001',
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'BATCH_UNDO_WINDOW_EXPIRED' });

    // Cross-group original operator TEMP_1V1 at 14m -> allowed
    const crossOk = buildEngineHarness({
      batch: makeBatch({
        batchMode: 'TEMP_1V1',
        operatorId: 'acc_mon_other',
        createdAt: new Date(NOW_MS - 14 * 60_000),
      }),
      timeslots: [makeTimeslot()],
      teacherMonitorProfileId: 'mon_00000001',
    });
    const res2 = await crossOk.service.undoSchedulingBatch('bch_00000001', {}, {
      accountId: 'acc_mon_other',
      role: 'MONITOR',
      monitorProfileId: 'mon_other',
    });
    expect(res2.undoneCount).toBe(1);
    expect(crossOk.notificationPort.notifyBatchUnscheduled).toHaveBeenCalledWith(
      expect.objectContaining({ crossGroup: true, targetMonitorProfileId: 'mon_00000001' })
    );

    // Cross-group original operator TEMP_1V1 at 16m -> expired
    const crossExpired = buildEngineHarness({
      batch: makeBatch({
        batchMode: 'TEMP_1V1',
        operatorId: 'acc_mon_other',
        createdAt: new Date(NOW_MS - 16 * 60_000),
      }),
      timeslots: [makeTimeslot()],
      teacherMonitorProfileId: 'mon_00000001',
    });
    await expect(
      crossExpired.service.undoSchedulingBatch('bch_00000001', {}, {
        accountId: 'acc_mon_other',
        role: 'MONITOR',
        monitorProfileId: 'mon_other',
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'BATCH_UNDO_WINDOW_EXPIRED' });

    // Cross-group non-operator -> 403
    const crossForbidden = buildEngineHarness({
      batch: makeBatch({
        batchMode: 'TEMP_1V1',
        operatorId: 'acc_mon00001',
        createdAt: new Date(NOW_MS - 5 * 60_000),
      }),
      timeslots: [makeTimeslot()],
      teacherMonitorProfileId: 'mon_00000001',
    });
    await expect(
      crossForbidden.service.undoSchedulingBatch('bch_00000001', {}, {
        accountId: 'acc_mon_stranger',
        role: 'MONITOR',
        monitorProfileId: 'mon_stranger',
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });
  });

  it('requires explicit confirmation for <3h lessons and replacedRenewalOrderId', async () => {
    const under3h = buildEngineHarness({
      batch: makeBatch(),
      timeslots: [
        makeTimeslot({ lessonStartAt: UNDER_3H_START, lessonEndAt: UNDER_3H_END }),
      ],
    });
    await expect(
      under3h.service.undoSchedulingBatch('bch_00000001', {}, {
        accountId: 'acc_adm00001',
        role: 'ADMIN',
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'BATCH_UNDO_UNDER_3H_CONFIRM_REQUIRED' });

    const okUnder3h = await under3h.service.undoSchedulingBatch(
      'bch_00000001',
      { confirmUnder3h: true },
      { accountId: 'acc_adm00001', role: 'ADMIN' }
    );
    expect(okUnder3h.hadUnder3h).toBe(true);

    const holdReplaced = buildEngineHarness({
      batch: makeBatch({ replacedRenewalOrderId: 'ord_ren00001' }),
      timeslots: [makeTimeslot()],
    });
    await expect(
      holdReplaced.service.undoSchedulingBatch('bch_00000001', {}, {
        accountId: 'acc_adm00001',
        role: 'ADMIN',
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'BATCH_UNDO_HOLD_REPLACEMENT_CONFIRM_REQUIRED',
    });

    const okHold = await holdReplaced.service.undoSchedulingBatch(
      'bch_00000001',
      { confirmHoldNotRestored: true },
      { accountId: 'acc_adm00001', role: 'ADMIN' }
    );
    expect(okHold.undoneCount).toBe(1);
  });

  it('handles GROUP_4W sync, logging, and post-commit notification error swallowing', async () => {
    const h = buildEngineHarness({
      batch: makeBatch({
        batchMode: 'GROUP_4W',
        studentProfileId: null,
        classId: 'cls_00000001',
      }),
      timeslots: [
        makeTimeslot({
          slotKind: 'GROUP',
          studentProfileId: null,
          classId: 'cls_00000001',
        }),
      ],
      classMonitorProfileId: 'mon_00000001',
      notifyError: new Error('notification down'),
    });

    const res = await h.service.undoSchedulingBatch('bch_00000001', {}, {
      accountId: 'acc_mon00001',
      role: 'MONITOR',
      monitorProfileId: 'mon_00000001',
    });

    expect(res.undoneCount).toBe(1);
    expect(h.occupancyMapper.deleteByTimeslotIds).toHaveBeenCalledWith(['ts_00000001'], expect.anything());
    expect(h.classSchedulePort.syncFirstScheduledAt).toHaveBeenCalledWith(expect.anything(), 'cls_00000001');
    expect(h.entityStateLogMapper.append).toHaveBeenCalledTimes(1);
    expect(h.operationRecordMapper.append).toHaveBeenCalledTimes(1);
    expect(h.notificationPort.notifyBatchUnscheduled).toHaveBeenCalledTimes(1);
  });

  it('round-trips latestUndoableFixedBatch through CalendarPayloadCompactor', () => {
    const batchDto: LatestUndoableFixedBatchDto = {
      batchId: 'bch_12345678',
      teacherId: 'tch_00000001',
      teacherDisplayName: 'David',
      studentProfileId: 'stu_00000001',
      studentNickname: 'AliceZ12',
      createdAt: new Date(NOW_MS - 3_600_000).toISOString(),
      expiresAt: new Date(NOW_MS + 23 * 3_600_000).toISOString(),
      originalScheduledCount: 4,
      undoableCount: 3,
      skippedCount: 1,
      hasUnder3h: false,
      replacedRenewalOrderId: null,
      undoableSlots: [
        {
          timeslotId: 'ts_00000001',
          lessonDate: '2026-12-28',
          slotStartAt: '19:00',
          slotEndAt: '19:30',
        },
      ],
    };

    const grid: CalendarWeekGridDto = {
      weekStartDate: '2026-12-28',
      weekEndDate: '2027-01-03',
      cycleIndex: 1,
      weekInCycle: 1,
      minTimeSlot: '18:00',
      maxTimeSlot: '21:00',
      visibleTimeSlots: ['18:00', '18:30', '19:00'],
      foldedGaps: [],
      days: [
        {
          lessonDate: '2026-12-28',
          weekday: 1,
          cells: {},
        },
      ],
      serverNowMs: NOW_MS,
      latestUndoableFixedBatch: batchDto,
    };

    const compacted = compactCalendarWeekGrid(grid);
    expect(compacted.latestUndoableFixedBatch).toEqual(batchDto);
    const hydrated = hydrateCalendarWeekGrid(compacted);
    expect(hydrated.latestUndoableFixedBatch).toEqual(batchDto);

    const nullCompacted = compactCalendarWeekGrid({ ...grid, latestUndoableFixedBatch: null });
    expect('latestUndoableFixedBatch' in nullCompacted).toBe(false);
  });

  it('resolves latestUndoableFixedBatch skipping empty newer batch and enforces monitor scoping', async () => {
    const newerEmpty = makeBatch({
      id: 'bch_newer',
      createdAt: new Date(NOW_MS - 30 * 60_000),
      slotSnapshotsJson: [
        { timeslotId: 'ts_empty', lessonDate: '2026-12-28', slotStartAt: '19:00', slotEndAt: '19:30' },
      ],
    });
    const olderValid = makeBatch({
      id: 'bch_older',
      createdAt: new Date(NOW_MS - 2 * 3_600_000),
      slotSnapshotsJson: [
        { timeslotId: 'ts_valid', lessonDate: '2026-12-28', slotStartAt: '20:00', slotEndAt: '20:30' },
      ],
    });

    const calendarService = new CalendarGridService({
      scheduleBatchTaskMapper: {
        listRecentFixedByTeacherIdSince: jest.fn(async () => [newerEmpty, olderValid]),
        listRecentFixedByStudentProfileIdSince: jest.fn(async () => [newerEmpty, olderValid]),
      } as never,
      timeslotMapper: {
        findTeacherLessonsInRange: jest.fn(async () => []),
        findByScheduleBatchId: jest.fn(async (batchId: string) =>
          batchId === 'bch_newer'
            ? [makeTimeslot({ id: 'ts_empty', status: 'UNSCHEDULED' })]
            : [makeTimeslot({ id: 'ts_valid', slotStartAt: '20:00', slotEndAt: '20:30' })]
        ),
      } as never,
      occupancyMapper: {
        findByTeacherInRange: jest.fn(async () => []),
      } as never,
      slotOverrideMapper: {
        findByTeacherInRange: jest.fn(async () => []),
      } as never,
      substitutionTicketMapper: {
        findLatestByTimeslotIds: jest.fn(async () => new Map()),
      } as never,
      teacherProfileMapper: {
        findByIds: jest.fn(async () =>
          new Map([
            [
              'tch_00000001',
              {
                id: 'tch_00000001',
                displayName: 'David',
                monitorProfileId: 'mon_00000001',
                classinQrKey: null,
              },
            ],
          ])
        ),
      } as never,
      studentProfileMapper: {
        listByParentAccount: jest.fn(async () => []),
        findByIds: jest.fn(async () =>
          new Map([
            [
              'stu_00000001',
              {
                id: 'stu_00000001',
                englishName: 'AliceZ12',
                monitorProfileId: 'mon_00000001',
                studentNote: null,
                status: 'ACTIVE',
              },
            ],
          ])
        ),
      } as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn(async () => ({
          teacherId: 'tch_00000001',
          displayName: 'David',
          monitorProfileId: 'mon_00000001',
          status: 'ACTIVE',
          resignationDate: null,
          currentPriceTierId: 'pt_1',
          currentPricePoints: 100,
          pendingPriceSchedule: null,
          weeklyTemplate: {},
        })),
      } as never,
      now: () => NOW_MS,
    });

    const ownerGrid = await calendarService.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1 },
      { accountId: 'acc_mon00001', role: 'MONITOR', monitorProfileId: 'mon_00000001' }
    );
    expect(ownerGrid.latestUndoableFixedBatch?.batchId).toBe('bch_older');
    expect(ownerGrid.latestUndoableFixedBatch?.teacherDisplayName).toBe('David');
    expect(ownerGrid.latestUndoableFixedBatch?.studentNickname).toBe('AliceZ12');

    const crossGrid = await calendarService.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1 },
      { accountId: 'acc_mon_other', role: 'MONITOR', monitorProfileId: 'mon_other' }
    );
    expect(crossGrid.latestUndoableFixedBatch).toBeNull();

    const parentGrid = await calendarService.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1 },
      { accountId: 'acc_par00001', role: 'PARENT' }
    );
    expect(parentGrid.latestUndoableFixedBatch).toBeNull();
  });

  it('registers M3D_BATCH_UNSCHEDULED in both zh and en notification template locales', () => {
    const rendered = renderNotificationTemplate({
      templateKey: 'M3D_BATCH_UNSCHEDULED',
      businessView: 'TEACHER',
      payload: {
        teacherName: 'David',
        lessonCount: 4,
        schedule: {
          mode: 'SINGLE_OR_FEW',
          slots: [{ lessonDate: '2026-12-28', startAt: '19:00', endAt: '19:30' }],
        },
      },
    });
    expect(rendered.titleZh).toContain('批量撤回');
    expect(rendered.titleEn).toContain('Batch Returned');
  });
});
