/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  AutoRenewalBatchWorkflow,
  AutoRenewalNotificationAdapter,
  AutoRenewalReleaseService,
  ClassScheduleService,
  RenewalReminderService,
  ScheduleHoldService,
} from '@topeetop/dream-core';
import { createAutoRenewalRuntime } from '../../src/composition/autoRenewal.composition.js';
import {
  POLL_LEAVE_AND_HOLD_JOB_KEY,
  RENEWAL_REMINDER_JOB_KEY,
} from '../../src/jobs/pollLeaveAndHold.job.js';
import { WEEKLY_MONDAY_PIPELINE_JOB_KEY } from '../../src/jobs/weeklyMondayPipeline.job.js';
import { createJobRegistry } from '../../src/scheduler.js';

function makeNotificationCenterService() {
  return {
    isReady: jest.fn().mockReturnValue(true),
    enqueueInTx: jest.fn().mockResolvedValue({
      notificationIds: [],
      recipientAccountIds: [],
      emailPayloads: [],
      flushed: false,
    }),
    flushPostCommit: jest.fn().mockResolvedValue(undefined),
  };
}

function scheduleHoldPortOf(service: unknown): { isReady(): boolean } {
  return (service as { scheduleHoldPort: { isReady(): boolean } }).scheduleHoldPort;
}

describe('auto-renewal worker wiring', () => {
  it('createAutoRenewalRuntime returns four non-empty instances', () => {
    const runtime = createAutoRenewalRuntime({
      notificationCenterService: makeNotificationCenterService() as never,
    });

    expect(runtime.batchWorkflow).toBeInstanceOf(AutoRenewalBatchWorkflow);
    expect(runtime.releaseService).toBeInstanceOf(AutoRenewalReleaseService);
    expect(runtime.reminderService).toBeInstanceOf(RenewalReminderService);
    expect(runtime.notificationAdapter).toBeInstanceOf(AutoRenewalNotificationAdapter);
  });

  it('injects the real ScheduleHoldService into the batch and release services', () => {
    const runtime = createAutoRenewalRuntime({
      notificationCenterService: makeNotificationCenterService() as never,
    });

    const batchHoldPort = scheduleHoldPortOf(runtime.batchWorkflow);
    const releaseHoldPort = scheduleHoldPortOf(runtime.releaseService);

    expect(batchHoldPort).toBeInstanceOf(ScheduleHoldService);
    expect(batchHoldPort.isReady()).toBe(true);
    expect(releaseHoldPort).toBeInstanceOf(ScheduleHoldService);
    expect(releaseHoldPort.isReady()).toBe(true);
  });

  it('injects a ClassScheduleService into the real ScheduleHoldService', () => {
    const runtime = createAutoRenewalRuntime({
      notificationCenterService: makeNotificationCenterService() as never,
    });

    const holdService = scheduleHoldPortOf(runtime.batchWorkflow);
    expect(holdService).toBeInstanceOf(ScheduleHoldService);

    const classSchedulePort = (holdService as unknown as {
      classSchedulePort: ClassScheduleService;
    }).classSchedulePort;
    expect(classSchedulePort).toBeInstanceOf(ClassScheduleService);
    expect(typeof classSchedulePort.syncFirstScheduledAt).toBe('function');
  });

  it('invokes the class schedule port during a group hold conversion', async () => {
    const client = {} as never;
    const syncFirstScheduledAt = jest.fn().mockResolvedValue(new Date('2026-02-02T01:00:00Z'));

    const holdService = new ScheduleHoldService({
      occupancyMapper: {
        lockHoldsByOrderId: jest.fn().mockResolvedValue([
          {
            id: 'occ000000001',
            lessonDate: '2026-02-02',
            slotStartAt: '09:00',
            slotEndAt: '09:30',
            lessonStartAt: new Date('2026-02-02T01:00:00Z'),
            lessonEndAt: new Date('2026-02-02T01:30:00Z'),
            teacherId: 'tch000000001',
            holdStudentProfileId: null,
            holdClassId: 'cls000000001',
          },
          {
            id: 'occ000000002',
            lessonDate: '2026-02-02',
            slotStartAt: '09:30',
            slotEndAt: '10:00',
            lessonStartAt: new Date('2026-02-02T01:30:00Z'),
            lessonEndAt: new Date('2026-02-02T02:00:00Z'),
            teacherId: 'tch000000001',
            holdStudentProfileId: null,
            holdClassId: 'cls000000001',
          },
        ]),
        upgradeHoldIdsToLessonPrimary: jest.fn().mockResolvedValue(undefined),
        deleteByIds: jest.fn().mockResolvedValue(undefined),
      } as never,
      timeslotMapper: {
        lockUnscheduledByOrderId: jest.fn().mockResolvedValue([
          {
            id: 'ts0000000001',
            slotKind: 'GROUP',
            studentProfileId: null,
            classId: 'cls000000001',
          },
        ]),
        markScheduled: jest.fn().mockResolvedValue({ id: 'ts0000000001' }),
      } as never,
      classSchedulePort: { syncFirstScheduledAt } as never,
    });

    const converted = await holdService.convertHoldsToScheduled(client, {
      orderId: 'ord000000001',
      nowUtc8: new Date('2026-01-01T00:00:00Z'),
    });

    expect(converted).toBe(1);
    expect(syncFirstScheduledAt).toHaveBeenCalledWith(client, 'cls000000001');
  });

  it('registered handlers delegate to the real services', async () => {
    const runtime = createAutoRenewalRuntime({
      notificationCenterService: makeNotificationCenterService() as never,
    });

    const batchSpy = jest
      .spyOn(runtime.batchWorkflow, 'runMondayAutoRenewalScan')
      .mockResolvedValue({
        generatedOrderCount: 0,
        reservedHoldCount: 0,
        skippedCount: 0,
        skippedReasons: {},
      });
    const releaseSpy = jest
      .spyOn(runtime.releaseService, 'releaseOverdueHolds')
      .mockResolvedValue({ releasedCount: 0, exemptedProofPendingCount: 0 });
    const reminderSpy = jest
      .spyOn(runtime.reminderService, 'sendT24hRenewalReminders')
      .mockResolvedValue({ remindedCount: 0 });

    const registry = createJobRegistry({
      weeklyMondayPipelinePort: runtime.batchWorkflow,
      pollLeaveAndHoldPort: runtime.releaseService,
      renewalReminderPort: runtime.reminderService,
    });

    const ctx = {
      scheduledAt: new Date('2026-02-03T01:30:00Z'),
      taskId: null,
      cronName: null,
      traceId: null,
      idempotencyKey: null,
    };

    await registry.getJob(WEEKLY_MONDAY_PIPELINE_JOB_KEY)!.handler(ctx);
    expect(batchSpy).toHaveBeenCalledTimes(1);
    expect(batchSpy).toHaveBeenCalledWith(expect.any(Date));

    await registry.getJob(POLL_LEAVE_AND_HOLD_JOB_KEY)!.handler(ctx);
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(releaseSpy).toHaveBeenCalledWith(
      expect.objectContaining({ exemptProofPending: true })
    );

    await registry.getJob(RENEWAL_REMINDER_JOB_KEY)!.handler(ctx);
    expect(reminderSpy).toHaveBeenCalledTimes(1);
    expect(reminderSpy).toHaveBeenCalledWith(expect.any(Date));

    batchSpy.mockRestore();
    releaseSpy.mockRestore();
    reminderSpy.mockRestore();
  });

  it('startup composition does not throw when optional deps are omitted', () => {
    expect(() =>
      createAutoRenewalRuntime({
        notificationCenterService: makeNotificationCenterService() as never,
        logger: { error: jest.fn() },
      })
    ).not.toThrow();
  });
});
