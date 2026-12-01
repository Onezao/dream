/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StaffStatusLogMapper } from '../../db/StaffStatusLogMapper.js';
import type { MonitorProfileRecord } from '../../types/teacherProfile.types.js';
import {
  AppointMonitorSchema,
  FailClosedStaffLifecycleGuardStub,
  StaffLifecycleGuardPort,
  StaffRoleInvalidationPort,
} from './teacher.types.js';

export interface MonitorServiceDeps {
  db?: DatabaseService;
  monitorProfileMapper?: MonitorProfileMapper;
  staffStatusLogMapper?: StaffStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  staffLifecycleGuardPort?: StaffLifecycleGuardPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  now?: () => number;
}

/**
 * Domain service managing monitor appointment, QR updates, listing, and fail-closed resignation.
 */
export class MonitorService {
  private readonly db?: DatabaseService;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly staffStatusLogMapper: StaffStatusLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly staffLifecycleGuardPort: StaffLifecycleGuardPort;
  private readonly staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  private readonly now: () => number;

  constructor(deps: MonitorServiceDeps = {}) {
    this.db = deps.db;
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.staffStatusLogMapper = deps.staffStatusLogMapper ?? new StaffStatusLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.staffLifecycleGuardPort =
      deps.staffLifecycleGuardPort ?? new FailClosedStaffLifecycleGuardStub();
    this.staffRoleInvalidationPort = deps.staffRoleInvalidationPort;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Appoints an account as an ACTIVE monitor.
   */
  async appointMonitor(
    actorAccountId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<MonitorProfileRecord> {
    const parsed = AppointMonitorSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const input = parsed.data;
    return this.runTx(async (client) => {
      const existing = await this.monitorProfileMapper.findByAccountId(input.accountId, client);
      if (existing && existing.status !== 'RESIGNED') {
        throw new ApiError(
          'An active or frozen monitor profile already exists for this account',
          409,
          'MONITOR_ACCOUNT_ALREADY_EXISTS'
        );
      }

      const created = await this.monitorProfileMapper.create(
        {
          accountId: input.accountId,
          status: 'ACTIVE',
          displayName: input.displayName,
          phone: input.phone ?? null,
          wechatQrKey: input.wechatQrKey ?? null,
          appointedBy: actorAccountId,
          appointedAt: new Date(this.now()),
        },
        client
      );

      await this.staffStatusLogMapper.append(
        {
          entityType: 'MONITOR',
          entityId: created.id,
          fromStatus: null,
          toStatus: 'ACTIVE',
          triggerSource: 'MONITOR_APPOINTED',
          actorAccountId,
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'MONITOR_APPOINTED',
          targetType: 'monitor_profile',
          targetId: created.id,
          beforeState: null,
          afterState: {
            accountId: created.accountId,
            displayName: created.displayName,
            status: created.status,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return created;
    });
  }

  /**
   * Updates a monitor's WeChat QR object key.
   */
  async updateMonitorQr(
    actorAccountId: string,
    monitorId: string,
    wechatQrKey: string | null,
    traceId?: string
  ): Promise<MonitorProfileRecord> {
    return this.runTx(async (client) => {
      const existing = await this.monitorProfileMapper.findByIdForUpdate(monitorId, client);
      if (!existing) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      const updated = await this.monitorProfileMapper.update(monitorId, { wechatQrKey }, client);
      if (!updated) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'MONITOR_QR_UPDATED',
          targetType: 'monitor_profile',
          targetId: monitorId,
          beforeState: { wechatQrKey: existing.wechatQrKey },
          afterState: { wechatQrKey: updated.wechatQrKey },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }

  /**
   * Lists all non-deleted monitor profiles.
   */
  async listMonitors(): Promise<MonitorProfileRecord[]> {
    return this.monitorProfileMapper.listAll();
  }

  /**
   * Transitions a monitor to RESIGNED after checking fail-closed blocking asset guards.
   */
  async startOrCompleteResignation(
    actorAccountId: string,
    monitorId: string,
    reason?: string,
    traceId?: string
  ): Promise<MonitorProfileRecord> {
    if (!this.staffLifecycleGuardPort.isReady()) {
      throw new ApiError('Staff lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
    }

    const updated = await this.runTx(async (client) => {
      const existing = await this.monitorProfileMapper.findByIdForUpdate(monitorId, client);
      if (!existing) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }
      if (existing.status === 'RESIGNED') {
        throw new ApiError('Monitor is already resigned', 409, 'MONITOR_ALREADY_RESIGNED');
      }

      const hasBlocking = await this.staffLifecycleGuardPort.hasBlockingAssetsForMonitorResign(
        monitorId,
        client
      );
      if (hasBlocking) {
        throw new ApiError(
          'Monitor has blocking active teachers, trial students, or settlements',
          409,
          'MONITOR_HAS_BLOCKING_ASSETS'
        );
      }

      const resigned = await this.monitorProfileMapper.update(
        monitorId,
        {
          status: 'RESIGNED',
          resignedAt: new Date(this.now()),
          resignedBy: actorAccountId,
        },
        client
      );
      if (!resigned) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      await this.staffStatusLogMapper.append(
        {
          entityType: 'MONITOR',
          entityId: monitorId,
          fromStatus: existing.status,
          toStatus: 'RESIGNED',
          triggerSource: 'MONITOR_RESIGNED',
          actorAccountId,
          reason: reason ?? null,
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'MONITOR_RESIGNED',
          targetType: 'monitor_profile',
          targetId: monitorId,
          beforeState: { status: existing.status },
          afterState: {
            status: 'RESIGNED',
            ...(reason?.trim() ? { reason: reason.trim() } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return resigned;
    });

    if (updated.accountId && this.staffRoleInvalidationPort) {
      await this.staffRoleInvalidationPort.invalidateAccounts([updated.accountId]);
    }

    return updated;
  }
}
