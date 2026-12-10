/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { executeTx as defaultExecuteTx, type DatabaseService } from '@topeetop/shared-core';
import {
  MonitorProfileMapper,
  NotificationCenterService,
  TeacherProfileMapper,
  type BusinessView,
  type NotificationDispatchItem,
  type PreparedDispatchHandle,
  type SchedulingNotificationPort,
} from '@topeetop/dream-core';

export interface SchedulingNotificationAdapterDeps {
  notificationCenterService: NotificationCenterService;
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  logger?: Pick<Console, 'error'>;
}

interface SchedulingRecipient {
  accountId: string;
  businessView: BusinessView;
}

/**
 * Infrastructure adapter emitting M3D batch-scheduling notifications through the
 * M4 notification center. Zero SQL.
 */
export class SchedulingNotificationAdapter implements SchedulingNotificationPort {
  private readonly notificationCenterService: NotificationCenterService;
  private readonly db?: DatabaseService;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly logger: Pick<Console, 'error'>;

  constructor(deps: SchedulingNotificationAdapterDeps) {
    this.notificationCenterService = deps.notificationCenterService;
    this.db = deps.db;
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.logger = deps.logger ?? console;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  async notifyBatchScheduled(params: {
    teacherId: string;
    batchId: string;
    mode: string;
    scheduledCount: number;
    crossGroup?: boolean;
    targetMonitorProfileId?: string | null;
  }): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error(
          '[scheduling-notification] notification center is not ready; skipping dispatch',
          params.batchId
        );
        return;
      }

      const recipients = await this.resolveRecipients(params);
      if (recipients.length === 0) {
        return;
      }

      const controlledTag = params.crossGroup ? 'SCHEDULE_CONFLICT' : 'LESSON_CHANGE';
      const dedupKey = `SCHEDULING_BATCH:${params.batchId}:${params.mode}`;
      const items: NotificationDispatchItem[] = recipients.map((recipient) => ({
        recipientAccountId: recipient.accountId,
        businessView: recipient.businessView,
        controlledTag,
        cardSurface: 'NEUTRAL',
        titleZh: '排课通知',
        titleEn: 'Scheduling Notification',
        summaryZh: `批次 ${params.batchId} · ${params.mode} · ${params.scheduledCount} 节`,
        summaryEn: `Batch ${params.batchId} · ${params.mode} · ${params.scheduledCount} slots`,
        bodyZh: `批次 ${params.batchId} 已按 ${params.mode} 完成排课，共 ${params.scheduledCount} 节。`,
        bodyEn: `Batch ${params.batchId} was scheduled in ${params.mode} mode with ${params.scheduledCount} slots.`,
        targetEntityType: 'SCHEDULE_BATCH',
        targetEntityId: params.batchId,
        dedupKey,
        sendEmail: false,
      }));

      const handle: PreparedDispatchHandle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);
    } catch (error) {
      // Post-commit notification must never fail or roll back the committed scheduling transaction.
      this.logger.error(
        '[scheduling-notification] failed to dispatch scheduling notification',
        error
      );
    }
  }

  async notifyScheduleConflicts(params: {
    classId: string;
    batchId: string;
    actorAccountId: string;
    conflicts: Array<{ studentProfileId: string; conflictType: '1V1' | 'HOLD' }>;
    notifyMonitorProfileIds: string[];
  }): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error(
          '[scheduling-notification] notification center is not ready; skipping conflict dispatch',
          params.batchId
        );
        return;
      }

      const recipients = new Map<string, SchedulingRecipient>();
      for (const monitorProfileId of params.notifyMonitorProfileIds) {
        const monitor = await this.monitorProfileMapper.findById(monitorProfileId);
        if (!monitor?.accountId) {
          continue;
        }
        if (monitor.accountId === params.actorAccountId) {
          continue;
        }
        if (recipients.has(monitor.accountId)) {
          continue;
        }
        recipients.set(monitor.accountId, {
          accountId: monitor.accountId,
          businessView: 'MONITOR',
        });
      }

      if (recipients.size === 0) {
        return;
      }

      const dedupKey = `SCHEDULE_CONFLICT:${params.classId}:${params.batchId}`;
      const items: NotificationDispatchItem[] = Array.from(recipients.values()).map(
        (recipient) => ({
          recipientAccountId: recipient.accountId,
          businessView: recipient.businessView,
          controlledTag: 'SCHEDULE_CONFLICT',
          cardSurface: 'NEUTRAL',
          titleZh: '排课冲突提醒',
          titleEn: 'Scheduling Conflict',
          summaryZh: `小班 ${params.classId} 批次 ${params.batchId} 与 ${params.conflicts.length} 名学员的 1v1/续费预占重叠`,
          summaryEn: `Group class ${params.classId} batch ${params.batchId} overlaps ${params.conflicts.length} student(s)`,
          bodyZh: `小班 ${params.classId} 的批次 ${params.batchId} 已完成排课，但与部分学员的 1v1 课次或续费预占重叠。`,
          bodyEn: `Batch ${params.batchId} of group class ${params.classId} was scheduled with 1v1/renewal-hold overlaps.`,
          targetEntityType: 'SCHEDULE_BATCH',
          targetEntityId: params.batchId,
          dedupKey,
          sendEmail: false,
        })
      );

      const handle: PreparedDispatchHandle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);
    } catch (error) {
      // Post-commit notification must never fail or roll back the committed scheduling transaction.
      this.logger.error(
        '[scheduling-notification] failed to dispatch scheduling conflict notification',
        error
      );
    }
  }

  private async resolveRecipients(params: {
    teacherId: string;
    targetMonitorProfileId?: string | null;
  }): Promise<SchedulingRecipient[]> {
    const recipients = new Map<string, SchedulingRecipient>();

    const teacher = await this.teacherProfileMapper.findById(params.teacherId);
    if (teacher?.accountId) {
      recipients.set(teacher.accountId, {
        accountId: teacher.accountId,
        businessView: 'TEACHER',
      });
    }

    if (params.targetMonitorProfileId) {
      const monitor = await this.monitorProfileMapper.findById(params.targetMonitorProfileId);
      if (monitor?.accountId && !recipients.has(monitor.accountId)) {
        recipients.set(monitor.accountId, {
          accountId: monitor.accountId,
          businessView: 'MONITOR',
        });
      }
    }

    return Array.from(recipients.values());
  }
}
