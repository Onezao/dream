/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  CrossMonitorRescueGuard,
  LeaveAndRescheduleService,
  SchedulingEngineService,
  SubstitutionService,
  type AnomalyRefundService,
  type CourseOrderService,
  type MonitorProfileMapper,
  type NotificationCenterService,
  type NotificationDispatchItem,
  type OrderDeductionPort,
  type PriceTierMapper,
  type ScheduleHoldService,
  type SlotOverrideService,
  type TeacherProfileMapper,
  type TeacherScheduleContext,
  type TeacherScheduleQueryPort,
  type TimeslotRecord,
} from '@topeetop/dream-core';
import {
  createM3Services,
  type M3CompositionDeps,
  type M3Ports,
} from '../src/composition/schedulingAttendance.composition.js';
import { SchedulingNotificationAdapter } from '../src/adapters/schedulingNotification.adapter.js';

/**
 * Behavior-level regression coverage for Phase 0 port wiring. Unlike the structural
 * `schedulingAttendancePortWiring.test.ts`, these tests drive the real adapters and real domain services
 * with mocked mapper/service dependencies, so they fail if a port is missing or wired
 * to the wrong collaborator.
 */

const FIXED_NOW = new Date('2026-12-01T00:00:00.000Z');

interface MockDb {
  db: DatabaseService;
  client: PoolClient;
  executeTx: jest.Mock;
}

function createMockDb(): MockDb {
  const client = { query: jest.fn().mockResolvedValue({ rows: [] }) } as unknown as PoolClient;
  const executeTx = jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client));
  return { db: { executeTx } as unknown as DatabaseService, client, executeTx };
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts_001',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord_001',
    studentProfileId: 'stu_1',
    classId: null,
    holderAccountId: 'mon_acc_1',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: 'TEMP',
    cancelledReason: null,
    lessonDate: '2026-12-03',
    slotStartAt: '10:00',
    slotEndAt: '10:30',
    lessonStartAt: new Date('2026-12-03T02:00:00.000Z'),
    lessonEndAt: new Date('2026-12-03T02:30:00.000Z'),
    originalTeacherId: 'tch_orig',
    currentTeacherId: 'tch_orig',
    actualStudentProfileId: 'stu_1',
    leaveState: 'NONE',
    scheduleBatchId: 'bat_1',
    completedAt: null,
    transferNote: null,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...overrides,
  };
}

function makeTeacherCtx(overrides: Partial<TeacherScheduleContext> = {}): TeacherScheduleContext {
  return {
    teacherId: 'tch_1',
    monitorProfileId: 'mon_1',
    status: 'ACTIVE',
    resignationDate: null,
    currentPriceTierId: 'tier_100',
    currentPricePoints: 100,
    pendingPriceSchedule: null,
    weeklyTemplate: {
      '1': ['09:00', '09:30', '10:00'],
      '2': ['09:00', '14:00'],
      '3': ['09:00'],
      '4': [],
      '5': [],
      '6': ['18:00', '18:30'],
      '7': [],
    },
    ...overrides,
  };
}

const TEACHER_PRICES: Record<string, { tierId: string; points: number }> = {
  tch_a: { tierId: 'tier_100', points: 100 },
  tch_b: { tierId: 'tier_120', points: 120 },
  tch_c: { tierId: 'tier_80', points: 80 },
  tch_1: { tierId: 'tier_100', points: 100 },
  t1: { tierId: 'tier_100', points: 100 },
  tch_orig: { tierId: 'tier_100', points: 100 },
};

interface FakeHarness {
  db: DatabaseService;
  client: PoolClient;
  executeTx: jest.Mock;
  teacherProfileMapper: {
    findById: jest.Mock;
    findAllWithDetails: jest.Mock;
  };
  priceTierMapper: { listActive: jest.Mock };
  teacherScheduleQueryPort: { getScheduleContext: jest.Mock };
  courseOrderService: {
    checkActiveAutoRenewalOrders: jest.Mock;
    cancelOrderWithClient: jest.Mock;
    createPaidTempOrderAndMintTimeslots: jest.Mock;
  };
  scheduleHoldService: {
    isReady: jest.Mock;
    releaseHolds: jest.Mock;
  };
}

function buildWiring(): { ports: M3Ports; fake: FakeHarness } {
  const { db, client, executeTx } = createMockDb();

  const teacherProfileMapper = {
    findById: jest.fn(async (teacherId: string) =>
      TEACHER_PRICES[teacherId]
        ? {
            id: teacherId,
            monitorProfileId: 'mon_1',
            status: 'ACTIVE',
            resignationDate: null,
            displayName: `Teacher ${teacherId}`,
          }
        : null
    ),
    findAllWithDetails: jest.fn(async () => [
      {
        id: 'tch_a',
        displayName: 'Alice',
        monitorProfileId: 'mon_1',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: 'tier_100',
        priceTierPoints: 100,
      },
      {
        id: 'tch_b',
        displayName: 'Bob',
        monitorProfileId: 'mon_1',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: 'tier_120',
        priceTierPoints: 120,
      },
      {
        id: 'tch_c',
        displayName: 'Carol',
        monitorProfileId: 'mon_1',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: 'tier_80',
        priceTierPoints: 80,
      },
    ]),
  };

  const priceTierMapper = {
    listActive: jest.fn(async () => [
      { id: 'tier_80', points: 80 },
      { id: 'tier_100', points: 100 },
      { id: 'tier_120', points: 120 },
    ]),
  };

  const teacherScheduleQueryPort = {
    getScheduleContext: jest.fn(async (teacherId: string) => {
      const price = TEACHER_PRICES[teacherId] ?? TEACHER_PRICES.tch_1;
      return makeTeacherCtx({
        teacherId,
        currentPriceTierId: price.tierId,
        currentPricePoints: price.points,
      });
    }),
  };

  const courseOrderService = {
    checkActiveAutoRenewalOrders: jest.fn().mockResolvedValue({
      pendingOrderIds: ['ord_1'],
      hasProofPendingOrder: false,
    }),
    cancelOrderWithClient: jest.fn().mockResolvedValue({ id: 'ord_1', status: 'CANCELLED' }),
    createPaidTempOrderAndMintTimeslots: jest.fn(),
  };

  const scheduleHoldService = {
    isReady: jest.fn().mockReturnValue(true),
    releaseHolds: jest.fn().mockResolvedValue(undefined),
  };

  const deps: M3CompositionDeps = {
    db,
    notificationCenterService: {
      isReady: jest.fn(() => true),
      enqueueInTx: jest.fn(),
      flushPostCommit: jest.fn(),
    } as unknown as NotificationCenterService,
    courseOrderService: courseOrderService as unknown as CourseOrderService,
    scheduleHoldService: scheduleHoldService as unknown as ScheduleHoldService,
    anomalyRefundService: {} as unknown as AnomalyRefundService,
    slotOverrideService: {} as unknown as SlotOverrideService,
    teacherScheduleQueryPort:
      teacherScheduleQueryPort as unknown as TeacherScheduleQueryPort,
    teacherProfileMapper: teacherProfileMapper as unknown as TeacherProfileMapper,
    priceTierMapper: priceTierMapper as unknown as PriceTierMapper,
  };

  const { ports } = createM3Services(deps);

  return {
    ports,
    fake: {
      db,
      client,
      executeTx,
      teacherProfileMapper,
      priceTierMapper,
      teacherScheduleQueryPort,
      courseOrderService,
      scheduleHoldService,
    },
  };
}

function captureThrow(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('Expected function to throw');
}

describe('M3 port behavior regressions', () => {
  describe('A. GET /substitution/candidates no longer 503s (real CandidateTeacherPoolAdapter)', () => {
    it('ranks real candidates with computed tierDelta/hasTaughtBefore/weeklyBookedCount', async () => {
      const { ports, fake } = buildWiring();

      const timeslot = makeTimeslot({
        id: 'ts_001',
        orderId: 'ord_001',
        studentProfileId: 'stu_1',
        actualStudentProfileId: 'stu_1',
        priceTierPoints: 100,
        lessonDate: '2026-12-03',
        slotStartAt: '10:00',
        slotEndAt: '10:30',
        lessonStartAt: new Date('2026-12-03T02:00:00.000Z'), // ~50h after FIXED_NOW
        lessonEndAt: new Date('2026-12-03T02:30:00.000Z'),
        originalTeacherId: 'tch_orig',
        currentTeacherId: 'tch_orig',
      });

      const timeslotMapper = {
        findByIdsForUpdate: jest.fn().mockResolvedValue([timeslot]),
        findTaughtBeforeTeacherIds: jest.fn().mockResolvedValue(new Set(['tch_a'])),
        countWeeklyBookedByTeachers: jest
          .fn()
          .mockResolvedValue(
            new Map([
              ['tch_a', 3],
              ['tch_b', 1],
              ['tch_c', 1],
            ])
          ),
      };
      const occupancyMapper = {
        findBusyTeacherIdsInSlots: jest.fn().mockResolvedValue(new Set<string>()),
      };

      const service = new SubstitutionService({
        db: fake.db,
        timeslotMapper: timeslotMapper as never,
        occupancyMapper: occupancyMapper as never,
        candidateTeacherPoolPort: ports.candidateTeacherPoolPort,
        teacherPricingQueryPort: ports.attendanceTeacherPricingPort,
        now: () => FIXED_NOW,
      });

      const actor = { accountId: 'acc_mon', role: 'MONITOR' as const, monitorProfileId: 'mon_1' };
      const result = await service.findCandidateTeachers(
        { timeslotIds: ['ts_001'] },
        actor
      );

      // Real adapter -> real mapper/service chain. Ordering: taught-before first,
      // then tier delta (-1 before +1), then weekly load/tie-break.
      expect(result.candidates.map((c) => c.teacherId)).toEqual(['tch_a', 'tch_c', 'tch_b']);
      expect(result.requiresHighTierWarning).toBe(false);
      expect(result.candidates[0]).toMatchObject({
        teacherId: 'tch_a',
        priceTierPoints: 100,
        tierDelta: 0,
        hasTaughtBefore: true,
        weeklyBookedCount: 3,
      });
      expect(result.candidates[1]).toMatchObject({
        teacherId: 'tch_c',
        priceTierPoints: 80,
        tierDelta: -1,
        hasTaughtBefore: false,
        weeklyBookedCount: 1,
      });
      expect(result.candidates[2]).toMatchObject({
        teacherId: 'tch_b',
        priceTierPoints: 120,
        tierDelta: 1,
        hasTaughtBefore: false,
        weeklyBookedCount: 1,
      });

      // Non-vacuity: the same service without the port still fails closed with 503.
      // This proves the passing assertion above depends on the real wired port.
      const controlService = new SubstitutionService({
        db: fake.db,
        timeslotMapper: timeslotMapper as never,
        occupancyMapper: occupancyMapper as never,
        now: () => FIXED_NOW,
      });
      await expect(
        controlService.findCandidateTeachers({ timeslotIds: ['ts_001'] }, actor)
      ).rejects.toMatchObject({ statusCode: 503, errorCode: 'CANDIDATE_POOL_NOT_READY' });
    });
  });

  describe('B. ownership permissions in both directions (real AttendanceOwnershipAdapter)', () => {
    it('resolves the owning monitor and enforces cross-monitor rescue rules', async () => {
      const { ports } = buildWiring();

      const ownership = await ports.teacherOwnershipPort.getTeacherOwnership('t1');
      expect(ownership).toMatchObject({ teacherId: 't1', monitorProfileId: 'mon_1' });

      const over3h = makeTimeslot({
        id: 'ts_over',
        lessonStartAt: new Date('2026-12-01T06:00:00.000Z'), // 6h before lesson vs FIXED_NOW
      });
      const under3h = makeTimeslot({
        id: 'ts_under',
        lessonStartAt: new Date('2026-12-01T02:00:00.000Z'), // 2h
      });

      const ownerActor = { accountId: 'acc_mon_1', role: 'MONITOR' as const, monitorProfileId: 'mon_1' };
      const otherActor = { accountId: 'acc_mon_2', role: 'MONITOR' as const, monitorProfileId: 'mon_2' };

      // Owning monitor is never treated as a cross-group rescue (even >= 3h).
      expect(
        CrossMonitorRescueGuard.evaluate({
          actor: ownerActor,
          action: 'RETURN_UNSCHEDULED_UNDER_3H',
          ownerMonitorProfileId: ownership.monitorProfileId,
          timeslots: [over3h],
          now: FIXED_NOW,
        })
      ).toEqual({ isCrossGroupRescue: false });

      // Non-owner >= 3h on the same action is forbidden.
      expect(
        captureThrow(() =>
          CrossMonitorRescueGuard.evaluate({
            actor: otherActor,
            action: 'RETURN_UNSCHEDULED_UNDER_3H',
            ownerMonitorProfileId: ownership.monitorProfileId,
            timeslots: [over3h],
            now: FIXED_NOW,
          })
        )
      ).toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });

      // Non-owner < 3h emergency rescue is allowed.
      expect(
        CrossMonitorRescueGuard.evaluate({
          actor: otherActor,
          action: 'SAME_TEACHER_MOVE',
          ownerMonitorProfileId: ownership.monitorProfileId,
          timeslots: [under3h],
          now: FIXED_NOW,
        })
      ).toEqual({ isCrossGroupRescue: true });

      // Non-owner >= 3h is forbidden.
      expect(
        captureThrow(() =>
          CrossMonitorRescueGuard.evaluate({
            actor: otherActor,
            action: 'SAME_TEACHER_MOVE',
            ownerMonitorProfileId: ownership.monitorProfileId,
            timeslots: [over3h],
            now: FIXED_NOW,
          })
        )
      ).toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });

      // Non-vacuity: with ownership unresolved (null), the owner is no longer
      // recognized and the same >= 3h action is rejected.
      expect(
        captureThrow(() =>
          CrossMonitorRescueGuard.evaluate({
            actor: ownerActor,
            action: 'SAME_TEACHER_MOVE',
            ownerMonitorProfileId: null,
            timeslots: [over3h],
            now: FIXED_NOW,
          })
        )
      ).toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });
    });

    it('lets the owning monitor return a >= 3h 1v1 lesson via the real ownership port', async () => {
      const { ports, fake } = buildWiring();

      const timeslot = makeTimeslot({
        id: 'ts_001',
        originalTeacherId: 't1',
        currentTeacherId: 't1',
        status: 'SCHEDULED',
        slotKind: 'ONE_ON_ONE',
        lessonStartAt: new Date('2026-12-03T02:00:00.000Z'), // ~50h, lenient return
      });

      const timeslotMapper = {
        findByIdsForUpdate: jest.fn().mockResolvedValue([timeslot]),
        unscheduleToPool: jest.fn().mockResolvedValue({ ...timeslot, status: 'UNSCHEDULED' }),
      };
      const occupancyMapper = { deleteByTimeslotId: jest.fn().mockResolvedValue(1) };
      const anomalyMapper = { create: jest.fn() };
      const operationRecordMapper = {
        append: jest.fn().mockResolvedValue({ id: 'opr_leave' }),
      };
      const entityStateLogMapper = { append: jest.fn().mockResolvedValue(undefined) };

      const service = new LeaveAndRescheduleService({
        db: fake.db,
        timeslotMapper: timeslotMapper as never,
        occupancyMapper: occupancyMapper as never,
        substitutionTicketMapper: {
          findActiveByTimeslotIdForUpdate: jest.fn().mockResolvedValue(null),
        } as never,
        attendanceAnomalyMapper: anomalyMapper as never,
        operationRecordMapper: operationRecordMapper as never,
        entityStateLogMapper: entityStateLogMapper as never,
        teacherOwnershipPort: ports.teacherOwnershipPort,
        now: () => FIXED_NOW,
      });

      const result = await service.submitOneOnOneLeave(
        { timeslotIds: ['ts_001'] },
        { accountId: 'acc_mon_1', role: 'MONITOR', monitorProfileId: 'mon_1' }
      );

      expect(result.disposition).toBe('UNSCHEDULED');
      expect(result.isCrossGroupRescue).toBe(false);
      expect(timeslotMapper.unscheduleToPool).toHaveBeenCalledWith('ts_001', expect.anything());
      expect(operationRecordMapper.append).toHaveBeenCalledTimes(1);
    });
  });

  describe('C. HOLD replacement branch executes (real OrderDeductionAdapter)', () => {
    function buildSchedulingMocks() {
      return {
        scheduleBatchTaskMapper: {
          findByIdempotencyKey: jest.fn().mockResolvedValue(null),
          insert: jest.fn().mockResolvedValue({ id: 'bat_1' }),
        },
        studentProfileMapper: {
          findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'stu_1' }),
        },
        slotOverrideMapper: { lockByTeacherSlots: jest.fn().mockResolvedValue([]) },
        classStudentMapper: {
          listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
        },
        occupancyMapper: {
          findStudentHoldConflicts: jest.fn().mockResolvedValue([]),
          insertOccupanciesStrict: jest.fn().mockResolvedValue([]),
        },
        timeslotMapper: {
          findStudent1v1Conflicts: jest.fn().mockResolvedValue([]),
          lockUnscheduled1v1ForScheduling: jest.fn().mockResolvedValue([
            makeTimeslot({
              id: 'ts_pool',
              status: 'UNSCHEDULED',
              lessonDate: '2026-12-07',
              slotStartAt: '09:00',
              slotEndAt: '09:30',
              lessonStartAt: new Date('2026-12-07T01:00:00.000Z'),
              lessonEndAt: new Date('2026-12-07T01:30:00.000Z'),
            }),
          ]),
          markScheduled: jest.fn().mockResolvedValue(makeTimeslot({ id: 'ts_pool' })),
          countEffectiveByStudent: jest.fn().mockResolvedValue(1),
        },
        entityStateLogMapper: { append: jest.fn().mockResolvedValue(undefined) },
      };
    }

    const input = {
      mode: 'FIXED_4W' as const,
      teacherId: 'tch_1',
      studentProfileId: 'stu_1',
      slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
    };
    const actor = { accountId: 'acc_mon', role: 'MONITOR' as const, monitorProfileId: 'mon_1' };

    it('cancels the pending renewal order and reports replacedRenewalOrderId', async () => {
      const { ports, fake } = buildWiring();
      const mocks = buildSchedulingMocks();

      const engine = new SchedulingEngineService({
        db: fake.db,
        ...mocks,
        teacherScheduleQueryPort: fake.teacherScheduleQueryPort as unknown as TeacherScheduleQueryPort,
        orderDeductionPort: ports.orderDeductionPort,
        scheduleHoldPort: fake.scheduleHoldService as unknown as ScheduleHoldService,
        now: () => FIXED_NOW.getTime(),
      } as never);

      const result = await engine.submitBatch(input, actor);

      expect(fake.courseOrderService.checkActiveAutoRenewalOrders).toHaveBeenCalledTimes(1);
      expect(fake.courseOrderService.checkActiveAutoRenewalOrders).toHaveBeenCalledWith(
        fake.client,
        'stu_1'
      );
      expect(fake.scheduleHoldService.releaseHolds).toHaveBeenCalledWith(
        fake.client,
        'ord_1',
        'REPLACED_BY_FIXED_BATCH'
      );
      // The real OrderDeductionAdapter forwards the optional traceId argument as
      // `undefined`, so the fifth argument is asserted explicitly rather than omitted.
      expect(fake.courseOrderService.cancelOrderWithClient).toHaveBeenCalledWith(
        fake.client,
        'ord_1',
        'acc_mon',
        'REPLACED_BY_FIXED_BATCH',
        undefined
      );
      expect(result.replacedRenewalOrderId).toBe('ord_1');
      expect(result.scheduledCount).toBe(1);
    });

    it('skips the replacement branch when the order-deduction port is absent', async () => {
      const { fake } = buildWiring();
      const mocks = buildSchedulingMocks();

      const engine = new SchedulingEngineService({
        db: fake.db,
        ...mocks,
        teacherScheduleQueryPort: fake.teacherScheduleQueryPort as unknown as TeacherScheduleQueryPort,
        orderDeductionPort: undefined as OrderDeductionPort | undefined,
        scheduleHoldPort: fake.scheduleHoldService as unknown as ScheduleHoldService,
        now: () => FIXED_NOW.getTime(),
      } as never);

      const result = await engine.submitBatch(input, actor);

      expect(result.replacedRenewalOrderId).toBeNull();
      expect(fake.courseOrderService.checkActiveAutoRenewalOrders).not.toHaveBeenCalled();
      expect(fake.courseOrderService.cancelOrderWithClient).not.toHaveBeenCalled();
      expect(fake.scheduleHoldService.releaseHolds).not.toHaveBeenCalled();
    });
  });

  describe('D. SchedulingNotificationAdapter.notifyTimeslotUnscheduled', () => {
    it('notifies original and substitute teachers (excluding actor) with ATTENDANCE_ALERT when ticket cancelled, else LESSON_CHANGE', async () => {
      const { db, executeTx } = createMockDb();
      const enqueueInTx = jest.fn().mockResolvedValue({ notificationIds: ['ntf_1'] });
      const flushPostCommit = jest.fn().mockResolvedValue(undefined);
      const notificationCenterService = {
        isReady: jest.fn().mockReturnValue(true),
        enqueueInTx,
        flushPostCommit,
      } as unknown as NotificationCenterService;

      const teacherProfileMapper = {
        findById: jest.fn().mockImplementation(async (id: string) => {
          if (id === 'tch_orig') {
            return { id: 'tch_orig', accountId: 'acc_orig_teacher' };
          }
          if (id === 'tch_cover') {
            return { id: 'tch_cover', accountId: 'acc_cover_teacher' };
          }
          return null;
        }),
      } as unknown as TeacherProfileMapper;

      const adapter = new SchedulingNotificationAdapter({
        notificationCenterService,
        db,
        teacherProfileMapper,
        monitorProfileMapper: {} as MonitorProfileMapper,
      });

      await adapter.notifyTimeslotUnscheduled({
        timeslotId: 'ts_1',
        slotKind: 'ONE_ON_ONE',
        lessonDate: '2026-12-01',
        slotStartAt: '11:00',
        originalTeacherId: 'tch_orig',
        currentTeacherId: 'tch_cover',
        studentProfileId: 'stu_1',
        classId: null,
        actorAccountId: 'acc_orig_teacher',
        cancelledTicketId: 'tkt_1',
      });

      expect(executeTx).toHaveBeenCalledTimes(1);
      expect(enqueueInTx).toHaveBeenCalledTimes(1);
      const [, alertItems] = enqueueInTx.mock.calls[0] as [PoolClient, NotificationDispatchItem[]];
      expect(alertItems.map((i) => i.recipientAccountId)).toEqual(['acc_cover_teacher']);
      expect(alertItems[0].controlledTag).toBe('ATTENDANCE_ALERT');
      expect(flushPostCommit).toHaveBeenCalledTimes(1);

      enqueueInTx.mockClear();
      await adapter.notifyTimeslotUnscheduled({
        timeslotId: 'ts_2',
        slotKind: 'ONE_ON_ONE',
        lessonDate: '2026-12-01',
        slotStartAt: '14:00',
        originalTeacherId: 'tch_orig',
        currentTeacherId: 'tch_orig',
        studentProfileId: 'stu_1',
        classId: null,
        actorAccountId: 'acc_mon1',
        cancelledTicketId: null,
      });

      const [, changeItems] = enqueueInTx.mock.calls[0] as [PoolClient, NotificationDispatchItem[]];
      expect(changeItems.map((i) => i.recipientAccountId)).toEqual(['acc_orig_teacher']);
      expect(changeItems[0].controlledTag).toBe('LESSON_CHANGE');
    });
  });
});
