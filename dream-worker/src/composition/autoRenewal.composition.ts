/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { DatabaseService } from '@topeetop/shared-core';
import {
  AdminAccountMapper,
  AutoRenewalBatchWorkflow,
  AutoRenewalNotificationAdapter,
  AutoRenewalReleaseService,
  ClassMapper,
  ClassScheduleService,
  CourseOrderItemMapper,
  CourseOrderMapper,
  EntityStateLogMapper,
  MonitorProfileMapper,
  NotificationCenterService,
  PriceTierMapper,
  RenewalReminderService,
  ScheduleHoldService,
  StudentProfileMapper,
  SubstitutionService,
  SystemConfigService,
  TeacherProfileMapper,
  TeacherService,
  TimeslotMapper,
  type TaskDelaySchedulerPort,
} from '@topeetop/dream-core';

export interface AutoRenewalRuntime {
  batchWorkflow: AutoRenewalBatchWorkflow;
  releaseService: AutoRenewalReleaseService;
  reminderService: RenewalReminderService;
  notificationAdapter: AutoRenewalNotificationAdapter;
}

export interface AutoRenewalRuntimeDeps {
  db?: DatabaseService;
  notificationCenterService: NotificationCenterService;
  substitutionService?: SubstitutionService;
  taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  now?: () => number;
  logger?: Pick<Console, 'error'>;
}

/**
 * Composes the real auto-renewal chain runtime:
 * - `AutoRenewalNotificationAdapter` bridges A3/A4/A5 events into M4 (controlled tag
 *   `RENEWAL_REMINDER`).
 * - `AutoRenewalBatchWorkflow` runs the Monday 08:30 pipeline port.
 * - `AutoRenewalReleaseService` runs the every-10-minutes overdue release port (delegating
 *   expired substitutions to the injected M3D `SubstitutionService`).
 * - `RenewalReminderService` runs the every-30-minutes T-24h / group T-48h reminder port.
 */
export function createAutoRenewalRuntime(deps: AutoRenewalRuntimeDeps): AutoRenewalRuntime {
  const db = deps.db;
  const now = deps.now ?? (() => Date.now());
  const logger = deps.logger ?? console;

  const courseOrderMapper = new CourseOrderMapper(db);
  const courseOrderItemMapper = new CourseOrderItemMapper(db);
  const timeslotMapper = new TimeslotMapper(db);
  const classMapper = new ClassMapper(db);
  const teacherProfileMapper = new TeacherProfileMapper(db);
  const monitorProfileMapper = new MonitorProfileMapper(db);
  const studentProfileMapper = new StudentProfileMapper(db);
  const adminAccountMapper = new AdminAccountMapper(db);
  const entityStateLogMapper = new EntityStateLogMapper(db);
  const priceTierMapper = new PriceTierMapper(db);

  const notificationAdapter = new AutoRenewalNotificationAdapter({
    db,
    notificationCenterService: deps.notificationCenterService,
    courseOrderMapper,
    studentProfileMapper,
    classMapper,
    monitorProfileMapper,
    adminAccountMapper,
    priceTierMapper,
    onTelemetryEvent: (event) => {
      console.info(event.event, event);
    },
    logger,
  });

  const systemConfigService = new SystemConfigService({ db, now });

  const classScheduleService = new ClassScheduleService({ db, timeslotMapper, classMapper });

  const scheduleHoldService = new ScheduleHoldService({
    db,
    timeslotMapper,
    classSchedulePort: classScheduleService,
  });

  const teacherService = new TeacherService({ db });

  const batchWorkflow = new AutoRenewalBatchWorkflow({
    db,
    courseOrderMapper,
    courseOrderItemMapper,
    timeslotMapper,
    classMapper,
    teacherProfileMapper,
    monitorProfileMapper,
    studentProfileMapper,
    priceTierMapper,
    systemConfigService,
    entityStateLogMapper,
    scheduleHoldPort: scheduleHoldService,
    teacherPricingPort: teacherService,
    notificationPort: notificationAdapter,
    taskDelaySchedulerPort: deps.taskDelaySchedulerPort,
    now,
  });

  const releaseService = new AutoRenewalReleaseService({
    db,
    courseOrderMapper,
    classMapper,
    timeslotMapper,
    entityStateLogMapper,
    scheduleHoldPort: scheduleHoldService,
    substitutionService: deps.substitutionService,
    notificationPort: notificationAdapter,
    now,
  });

  const reminderService = new RenewalReminderService({
    db,
    courseOrderMapper,
    systemConfigService,
    notificationPort: notificationAdapter,
    now,
  });

  return { batchWorkflow, releaseService, reminderService, notificationAdapter };
}
