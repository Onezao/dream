/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  renderNotificationTemplate,
  SchedulingEngineService,
  TrialForceSubmitAuditAdapter,
  type NotificationDispatchItem,
  type TrialForceSubmitAuditPayload,
} from '../../src/index.js';

function makePayload(
  overrides: Partial<TrialForceSubmitAuditPayload> = {}
): TrialForceSubmitAuditPayload {
  return {
    orderId: 'ord_trial_01',
    studentProfileId: 'stu_trial_01',
    studentCanonicalName: 'LeoZ12',
    actorAccountId: 'accMon00001',
    actorRole: 'MONITOR',
    monitorName: 'Monitor Lin',
    totalLessons: 4,
    expectedPoints: 400,
    receivedPoints: 360,
    pointsDelta: -40,
    forceReason: 'Special trial bundle discount',
    traceId: 'trace-123',
    ...overrides,
  };
}

describe('TrialForceSubmitAuditAdapter & R3A templates', () => {
  it('enqueues NEUTRAL in-app audit cards (sendEmail: false) to all active admin accounts for MONITOR', async () => {
    const client = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
    const db = {
      executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    };
    const adminAccountMapper = {
      listActiveAccountIds: jest.fn().mockResolvedValue(['accAdmin01', 'accAdmin02']),
    };
    const notificationCenterService = {
      isReady: jest.fn().mockReturnValue(true),
      enqueueInTx: jest.fn().mockResolvedValue({
        notificationIds: ['n1', 'n2'],
        recipientAccountIds: ['accAdmin01', 'accAdmin02'],
        emailPayloads: [],
        flushed: false,
      }),
      flushPostCommit: jest.fn().mockResolvedValue(undefined),
    };
    const logger = { error: jest.fn(), info: jest.fn() };

    const adapter = new TrialForceSubmitAuditAdapter({
      db: db as never,
      notificationCenterService: notificationCenterService as never,
      adminAccountMapper: adminAccountMapper as never,
      logger,
    });

    await adapter.notifyAfterCommit(makePayload());

    expect(adminAccountMapper.listActiveAccountIds).toHaveBeenCalledTimes(1);
    expect(notificationCenterService.enqueueInTx).toHaveBeenCalledTimes(1);
    expect(notificationCenterService.flushPostCommit).toHaveBeenCalledTimes(1);

    const items = notificationCenterService.enqueueInTx.mock.calls[0][1] as NotificationDispatchItem[];
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.recipientAccountId)).toEqual(['accAdmin01', 'accAdmin02']);
    for (const item of items) {
      expect(item.businessView).toBe('ADMIN');
      expect(item.controlledTag).toBe('RENEWAL_REMINDER');
      expect(item.cardSurface).toBe('NEUTRAL');
      expect(item.sendEmail).toBe(false);
      expect(item.targetEntityType).toBe('COURSE_ORDER');
      expect(item.targetEntityId).toBe('ord_trial_01');
      expect(item.actionTargetRoute).toBe('/orders/ord_trial_01');
      expect(item.dedupKey).toBe('TRIAL_FORCE_SUBMIT_AUDIT:ord_trial_01:360');
      expect(item.bodyZh).toContain('ord_trial_01');
      expect(item.bodyZh).toContain('LeoZ12');
      expect(item.bodyZh).toContain('Monitor Lin');
      expect(item.bodyZh).toContain('-40');
      expect(item.bodyZh).toContain('Special trial bundle discount');
      expect(item.bodyEn).toContain('ord_trial_01');
      expect(item.bodyEn).toContain('LeoZ12');
      expect(item.bodyEn).toContain('Monitor Lin');
      expect(item.bodyEn).toContain('-40');
      expect(item.bodyEn).toContain('Special trial bundle discount');
    }
  });

  it('does not notify when actorRole is ADMIN', async () => {
    const adminAccountMapper = { listActiveAccountIds: jest.fn() };
    const notificationCenterService = {
      isReady: jest.fn().mockReturnValue(true),
      enqueueInTx: jest.fn(),
      flushPostCommit: jest.fn(),
    };

    const adapter = new TrialForceSubmitAuditAdapter({
      notificationCenterService: notificationCenterService as never,
      adminAccountMapper: adminAccountMapper as never,
    });

    await adapter.notifyAfterCommit(makePayload({ actorRole: 'ADMIN' }));

    expect(adminAccountMapper.listActiveAccountIds).not.toHaveBeenCalled();
    expect(notificationCenterService.enqueueInTx).not.toHaveBeenCalled();
  });

  it('logs and swallows notification failures without throwing', async () => {
    const client = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
    const db = {
      executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    };
    const logger = { error: jest.fn(), info: jest.fn() };
    const adapter = new TrialForceSubmitAuditAdapter({
      db: db as never,
      adminAccountMapper: {
        listActiveAccountIds: jest.fn().mockResolvedValue(['accAdmin01']),
      } as never,
      notificationCenterService: {
        isReady: jest.fn().mockReturnValue(true),
        enqueueInTx: jest.fn().mockRejectedValue(new Error('db down')),
        flushPostCommit: jest.fn(),
      } as never,
      logger,
    });

    await expect(adapter.notifyAfterCommit(makePayload())).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
  });

  it('includes editVersion in dedupKey so A -> B -> A price edits do not collapse', async () => {
    const client = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
    const db = {
      executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    };
    const notificationCenterService = {
      isReady: jest.fn().mockReturnValue(true),
      enqueueInTx: jest.fn().mockResolvedValue({
        notificationIds: ['n1'],
        recipientAccountIds: ['accAdmin01'],
        emailPayloads: [],
        flushed: false,
      }),
      flushPostCommit: jest.fn().mockResolvedValue(undefined),
    };
    const adapter = new TrialForceSubmitAuditAdapter({
      db: db as never,
      adminAccountMapper: {
        listActiveAccountIds: jest.fn().mockResolvedValue(['accAdmin01']),
      } as never,
      notificationCenterService: notificationCenterService as never,
    });

    await adapter.notifyAfterCommit(makePayload({ editVersion: 1, receivedPoints: 360 }));
    await adapter.notifyAfterCommit(makePayload({ editVersion: 3, receivedPoints: 360 }));

    const firstItems = notificationCenterService.enqueueInTx.mock.calls[0][1] as NotificationDispatchItem[];
    const secondItems = notificationCenterService.enqueueInTx.mock.calls[1][1] as NotificationDispatchItem[];
    expect(firstItems[0].dedupKey).toBe('TRIAL_FORCE_SUBMIT_AUDIT:ord_trial_01:v1:360');
    expect(secondItems[0].dedupKey).toBe('TRIAL_FORCE_SUBMIT_AUDIT:ord_trial_01:v3:360');
    expect(firstItems[0].dedupKey).not.toBe(secondItems[0].dedupKey);
  });

  it('renders M2A_TRIAL_FORCE_SUBMIT_AUDIT and M2A_SKIPPED_TRIAL_LIMIT in zh-CN and en-US', () => {
    const audit = renderNotificationTemplate({
      templateKey: 'M2A_TRIAL_FORCE_SUBMIT_AUDIT',
      businessView: 'ADMIN',
      isGroupClass: false,
      payload: {
        orderId: 'ord_trial_02',
        studentCanonicalName: 'MiaK08',
        monitorName: 'Monitor Zhou',
        totalLessons: 3,
        expectedPoints: 300,
        receivedPoints: 270,
        pointsDelta: -30,
        forceReason: 'Onboarding trial offer',
      },
    });
    expect(audit.titleZh).toBeTruthy();
    expect(audit.titleEn).toBeTruthy();
    expect(audit.bodyZh).toContain('MiaK08');
    expect(audit.bodyEn).toContain('MiaK08');

    const skipped = renderNotificationTemplate({
      templateKey: 'M2A_SKIPPED_TRIAL_LIMIT',
      businessView: 'MONITOR',
      isGroupClass: false,
      payload: {
        student: { canonicalEnglishName: 'MiaK08', petName: 'XiaoMi' },
        teacherName: 'Teacher Emma',
        scheduleSummary: 'Mon 19:00',
        lessonCount: 6,
        maxLessons: 4,
      },
    });
    expect(skipped.bodyZh).toContain('MiaK08');
    expect(skipped.bodyZh).not.toContain('XiaoMi');
    expect(skipped.bodyZh).toContain('6');
    expect(skipped.bodyZh).toContain('4');
    expect(skipped.bodyEn).toContain('MiaK08');
    expect(skipped.bodyEn).not.toContain('XiaoMi');
  });

  it('SchedulingEngineService emits ZERO R3A audit notifications when outer tx rolls back on hold conflict', async () => {
    const client = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
    const db = {
      executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    };
    const trialForceSubmitAuditPort = {
      notifyAfterCommit: jest.fn().mockResolvedValue(undefined),
    };
    const orderDeductionPort = {
      findPreScheduledByIdempotencyKey: jest.fn().mockResolvedValue(null),
      findActivePreScheduledByStudentTeacher: jest.fn().mockResolvedValue([]),
      checkActiveAutoRenewalOrders: jest
        .fn()
        .mockResolvedValue({ pendingOrderIds: [], hasProofPendingOrder: false }),
      createPreScheduledOrderWithClient: jest.fn().mockResolvedValue({
        id: 'ord_pre_01',
        orderKind: 'ONE_ON_ONE',
        source: 'PRE_SCHEDULED',
        status: 'PENDING_CONFIRM',
        studentProfileId: 'stu_trial_01',
        parentAccountId: null,
        classId: null,
        holderAccountId: 'accMon00001',
        intendedTeacherProfileId: 'tch_01',
        hasExtraPrepFee: false,
        totalLessons: 1,
        expectedPoints: 100,
        receivedPoints: 80,
        forceSubmitReason: 'Trial discount',
        overdueCancelAt: new Date('2027-01-05T00:00:00Z'),
        preScheduleKind: 'TEMP',
        editVersion: 0,
      }),
    };
    const scheduleHoldPort = {
      isReady: () => true,
      reserveExplicitHolds: jest.fn().mockRejectedValue(new Error('SLOT_OCCUPIED')),
    };

    const service = new SchedulingEngineService({
      db: db as never,
      orderDeductionPort: orderDeductionPort as never,
      scheduleHoldPort: scheduleHoldPort as never,
      trialForceSubmitAuditPort,
      studentProfileMapper: {
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'stu_trial_01',
          nickname: 'LeoZ12',
          status: 'UNBOUND',
          accountId: null,
        }),
      } as never,
      timeslotMapper: {
        listUnscheduledFifoForUpdate: jest.fn().mockResolvedValue([]),
        countEffectiveByStudent: jest.fn().mockResolvedValue(0),
      } as never,
      slotOverrideMapper: {
        listByTeacherAndDateRangeForUpdate: jest.fn().mockResolvedValue([]),
      } as never,
      occupancyMapper: {
        listByTeacherAndDateRangeForUpdate: jest.fn().mockResolvedValue([]),
      } as never,
      scheduleBatchTaskMapper: {
        findByIdempotencyKey: jest.fn().mockResolvedValue(null),
      } as never,
      teacherScheduleQueryPort: {
        getTeacherScheduleContext: jest.fn().mockResolvedValue({
          teacherId: 'tch_01',
          status: 'ACTIVE',
          monitorProfileId: 'mon_01',
          resignationDate: null,
          weeklyTemplates: [{ weekday: 2, startSlot: 20, endSlot: 21 }],
          getEffectiveTierOnDate: jest.fn().mockResolvedValue({ tierId: 'pt_1', points: 100 }),
        }),
      } as never,
      teacherOwnershipPort: {
        isTeacherManagedByMonitor: jest.fn().mockResolvedValue(true),
      } as never,
      studentScheduleConflictChecker: {
        checkConflicts: jest.fn().mockResolvedValue({ hasHardConflict: false, warnings: [] }),
      } as never,
      now: () => new Date('2027-01-01T00:00:00Z').getTime(),
    });

    await expect(
      service.submitBatch(
        {
          mode: 'TEMP_1V1',
          teacherId: 'tch_01',
          studentProfileId: 'stu_trial_01',
          slots: [{ lessonDate: '2027-01-05', slotStartAt: '10:00' }],
          preSchedule: {
            enabled: true,
            useExistingSameTierCredits: false,
            receivedPoints: 80,
            forceSubmit: true,
            forceReason: 'Trial discount',
          },
        },
        {
          accountId: 'accMon00001',
          accountName: 'Monitor Lin',
          role: 'MONITOR',
          monitorProfileId: 'mon_01',
        }
      )
    ).rejects.toThrow();

    expect(trialForceSubmitAuditPort.notifyAfterCommit).not.toHaveBeenCalled();
  });
});
