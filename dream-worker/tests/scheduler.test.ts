/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import cron from 'node-cron';
import { createScheduler } from '../src/scheduler.js';
import {
  createNotificationCleanupHandler,
  NOTIFICATION_CLEANUP_CRON,
  NOTIFICATION_CLEANUP_RETENTION_DAYS,
  type NotificationCleanupPort,
} from '../src/jobs/notificationCleanup.job.js';
import {
  createTrialExpiryHandler,
  TRIAL_EXPIRY_CRON,
  TRIAL_EXPIRY_TIMEZONE,
  type TrialExpiryPort,
} from '../src/jobs/trialExpiry.job.js';
import type { GroupClassRecord } from '@topeetop/dream-core';
import {
  createStaffLifecycleHandler,
  STAFF_LIFECYCLE_CRON,
  STAFF_LIFECYCLE_TIMEZONE,
  type StaffLifecyclePort,
} from '../src/jobs/staffLifecycle.job.js';
import {
  createDailyUnassignedClassRemindHandler,
  UNASSIGNED_CLASS_REMIND_CRON,
  UNASSIGNED_CLASS_REMIND_TIMEZONE,
  type UnassignedClassRemindPort,
} from '../src/jobs/dailyUnassignedClassRemind.job.js';

describe('dream-worker scheduler & notification cleanup(7)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('registers daily 0 3 * * * cleanup job and invokes notificationManager.cleanup(7)', async () => {
    const stopMock = jest.fn();
    const callbacks = new Map<string, () => Promise<void> | void>();
    const scheduleSpy = jest
      .spyOn(cron, 'schedule')
      .mockImplementation((expression, callback) => {
        callbacks.set(expression, callback as () => Promise<void> | void);
        return { stop: stopMock } as unknown as cron.ScheduledTask;
      });

    const mockNotificationManager: NotificationCleanupPort = {
      cleanup: jest.fn(async () => 12),
    };
    const mockLifecycleService: TrialExpiryPort = {
      runDailyTrialExpiryBatch: jest.fn(async () => ({ archivedCount: 2 })),
    };
    const mockTeacherService: StaffLifecyclePort = {
      runDailyResignationAndPriceBatch: jest.fn(async () => ({
        appliedSchedulesCount: 1,
        resignedTeachersCount: 0,
      })),
    };
    const mockUnassignedClass: GroupClassRecord = {
      id: 'cls000000001',
      name: 'Unassigned Class A',
      shortName: 'UCA',
      monitorProfileId: 'monProf00001',
      teacherProfileId: null,
      maxStudents: 3,
      feePointsPerLesson: 50,
      hasEverOrdered: false,
      firstScheduledAt: null,
      autoRenewalPaused: false,
      status: 'ACTIVE',
      dissolveReason: null,
      dissolveDisposition: null,
      dissolveRemark: null,
      dissolvedAt: null,
      archivedAt: null,
      createdBy: 'accMonitor01',
      deletedAt: null,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      updatedAt: new Date('2026-11-01T00:00:00Z'),
    };
    const mockClassService: UnassignedClassRemindPort = {
      findUnassignedClassesForRemind: jest.fn(async () => [mockUnassignedClass]),
    };
    const mockDispatcher = jest.fn(async () => {});

    const scheduler = createScheduler({
      notificationManager: mockNotificationManager,
      studentLifecycleService: mockLifecycleService,
      teacherService: mockTeacherService,
      classService: mockClassService,
      unassignedClassRemindDispatcher: mockDispatcher,
    });
    scheduler.start();

    expect(scheduleSpy).toHaveBeenCalledWith(NOTIFICATION_CLEANUP_CRON, expect.any(Function));
    expect(scheduleSpy).toHaveBeenCalledWith(
      TRIAL_EXPIRY_CRON,
      expect.any(Function),
      { timezone: TRIAL_EXPIRY_TIMEZONE }
    );
    expect(scheduleSpy).toHaveBeenCalledWith(
      STAFF_LIFECYCLE_CRON,
      expect.any(Function),
      { timezone: STAFF_LIFECYCLE_TIMEZONE }
    );
    expect(scheduleSpy).toHaveBeenCalledWith(
      UNASSIGNED_CLASS_REMIND_CRON,
      expect.any(Function),
      { timezone: UNASSIGNED_CLASS_REMIND_TIMEZONE }
    );

    await callbacks.get(NOTIFICATION_CLEANUP_CRON)?.();
    expect(mockNotificationManager.cleanup).toHaveBeenCalledTimes(1);
    expect(mockNotificationManager.cleanup).toHaveBeenCalledWith(
      NOTIFICATION_CLEANUP_RETENTION_DAYS
    );

    await callbacks.get(TRIAL_EXPIRY_CRON)?.();
    expect(mockLifecycleService.runDailyTrialExpiryBatch).toHaveBeenCalledTimes(1);

    await callbacks.get(STAFF_LIFECYCLE_CRON)?.();
    expect(mockTeacherService.runDailyResignationAndPriceBatch).toHaveBeenCalledTimes(1);

    await callbacks.get(UNASSIGNED_CLASS_REMIND_CRON)?.();
    expect(mockClassService.findUnassignedClassesForRemind).toHaveBeenCalledTimes(1);
    expect(mockDispatcher).toHaveBeenCalledWith([mockUnassignedClass]);

    scheduler.stop();
    expect(stopMock).toHaveBeenCalledTimes(4);
  });

  it('safely no-ops when notificationManager is not initialized', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const handler = createNotificationCleanupHandler(null);

    await expect(handler()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('skipping cleanup(7)')
    );
  });

  it('safely no-ops when studentLifecycleService is not initialized', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const handler = createTrialExpiryHandler(null);

    await expect(handler()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('skipping daily trial expiry batch')
    );
  });

  it('safely no-ops when teacherService is not initialized', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const handler = createStaffLifecycleHandler(null);

    await expect(handler()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('skipping daily resignation and price batch')
    );
  });

  it('safely no-ops when classService or dispatcher is not initialized', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});

    const uninitHandler = createDailyUnassignedClassRemindHandler(null);
    await expect(uninitHandler()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('skipping daily unassigned class reminder')
    );

    const mockClassService: UnassignedClassRemindPort = {
      findUnassignedClassesForRemind: jest.fn(async () => [
        { id: 'cls000000001' } as GroupClassRecord,
      ]),
    };
    const noDispatcherHandler = createDailyUnassignedClassRemindHandler(mockClassService, null);
    await expect(noDispatcherHandler()).resolves.toBeUndefined();
    expect(infoSpy).toHaveBeenCalledWith(
      expect.stringContaining('M4 notification dispatcher not wired yet')
    );
  });
});
