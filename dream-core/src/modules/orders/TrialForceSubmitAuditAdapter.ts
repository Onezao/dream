/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, executeTx as defaultExecuteTx } from '@topeetop/shared-core';
import { AdminAccountMapper } from '../../db/AdminAccountMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import type {
  M4NotificationPort,
  NotificationDispatchItem,
} from '../notification/notification.types.js';
import { renderNotificationTemplate } from '../notification/templates/index.js';
import type {
  TrialForceSubmitAuditPayload,
  TrialForceSubmitAuditPort,
} from './orders.types.js';

export interface TrialForceSubmitAuditAdapterDeps {
  db?: DatabaseService;
  notificationCenterService: M4NotificationPort;
  adminAccountMapper?: AdminAccountMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  logger?: Pick<Console, 'error' | 'info'>;
}

/**
 * Post-commit M4 adapter for R3A trial order force-submit audit notifications.
 * Sends a NEUTRAL in-app card (no email) to every ACTIVE admin account.
 * Failures are logged and swallowed so committed orders are never rolled back.
 */
export class TrialForceSubmitAuditAdapter implements TrialForceSubmitAuditPort {
  private readonly db?: DatabaseService;
  private readonly notificationCenterService: M4NotificationPort;
  private readonly adminAccountMapper: AdminAccountMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly logger: Pick<Console, 'error' | 'info'>;

  constructor(deps: TrialForceSubmitAuditAdapterDeps) {
    this.db = deps.db;
    this.notificationCenterService = deps.notificationCenterService;
    this.adminAccountMapper = deps.adminAccountMapper ?? new AdminAccountMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.logger = deps.logger ?? console;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Enqueues and flushes M2A_TRIAL_FORCE_SUBMIT_AUDIT to all active admin accounts.
   * Only emits when actorRole === 'MONITOR'.
   */
  async notifyAfterCommit(payload: TrialForceSubmitAuditPayload): Promise<void> {
    if (payload.actorRole !== 'MONITOR') {
      return;
    }

    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error('[TrialForceSubmitAudit] notification center not ready; skipped', {
          orderId: payload.orderId,
          studentProfileId: payload.studentProfileId,
        });
        return;
      }

      const adminAccountIds = await this.adminAccountMapper.listActiveAccountIds();
      if (adminAccountIds.length === 0) {
        return;
      }

      let monitorName = payload.monitorName.trim();
      if (!monitorName) {
        const monitor = await this.monitorProfileMapper.findByAccountId(payload.actorAccountId);
        monitorName = monitor?.displayName || payload.actorAccountId;
      }

      const rendered = renderNotificationTemplate({
        templateKey: 'M2A_TRIAL_FORCE_SUBMIT_AUDIT',
        businessView: 'ADMIN',
        isGroupClass: false,
        payload: {
          orderId: payload.orderId,
          studentCanonicalName: payload.studentCanonicalName,
          monitorName,
          totalLessons: payload.totalLessons,
          expectedPoints: payload.expectedPoints,
          receivedPoints: payload.receivedPoints,
          pointsDelta: payload.pointsDelta,
          forceReason: payload.forceReason,
        },
      });

      const dedupKey =
        payload.editVersion !== undefined
          ? `TRIAL_FORCE_SUBMIT_AUDIT:${payload.orderId}:v${payload.editVersion}:${payload.receivedPoints}`
          : `TRIAL_FORCE_SUBMIT_AUDIT:${payload.orderId}:${payload.receivedPoints}`;
      const actionTargetRoute = `/orders/${payload.orderId}`;

      const items: NotificationDispatchItem[] = adminAccountIds.map((adminAccountId) => ({
        recipientAccountId: adminAccountId,
        businessView: 'ADMIN',
        controlledTag: 'RENEWAL_REMINDER',
        cardSurface: 'NEUTRAL',
        titleZh: rendered.titleZh,
        titleEn: rendered.titleEn,
        summaryZh: rendered.summaryZh,
        summaryEn: rendered.summaryEn,
        bodyZh: rendered.bodyZh,
        bodyEn: rendered.bodyEn,
        actionLabelZh: rendered.actionLabelZh,
        actionLabelEn: rendered.actionLabelEn,
        actionTargetRoute,
        targetEntityType: 'COURSE_ORDER',
        targetEntityId: payload.orderId,
        dedupKey,
        sendEmail: false,
      }));

      const handle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);

      this.logger.info?.('[TrialForceSubmitAudit] TRIAL_ORDER_FORCE_SUBMIT_AUDITED', {
        orderId: payload.orderId,
        studentProfileId: payload.studentProfileId,
        actorAccountId: payload.actorAccountId,
        expectedPoints: payload.expectedPoints,
        receivedPoints: payload.receivedPoints,
        adminRecipientCount: adminAccountIds.length,
        traceId: payload.traceId ?? null,
      });
    } catch (error) {
      this.logger.error('[TrialForceSubmitAudit] dispatch failed', {
        orderId: payload.orderId,
        studentProfileId: payload.studentProfileId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
