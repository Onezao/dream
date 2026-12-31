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
import type {
  MonitorProfileRecord,
  UpdateMonitorProfileDbInput,
} from '../../types/teacherProfile.types.js';
import { AuditHelper } from '../shared/AuditHelper.js';
import {
  AuthAccountPort,
  AuthAccountSummary,
  maskEmailAddress,
} from '../identity/identity.types.js';
import {
  AppointMonitorSchema,
  FailClosedStaffLifecycleGuardStub,
  MonitorListItemDto,
  StaffAccountLookupResult,
  StaffLifecycleGuardPort,
  StaffRoleInvalidationPort,
  UpdateMonitorProfileSchema,
  parseEmailLookupInput,
  resolveActiveAccountIdByEmail,
} from './teacher.types.js';

export interface MonitorServiceDeps {
  db?: DatabaseService;
  monitorProfileMapper?: MonitorProfileMapper;
  staffStatusLogMapper?: StaffStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  staffLifecycleGuardPort?: StaffLifecycleGuardPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  accountLookupPort?: AuthAccountPort;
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
  private readonly accountLookupPort?: AuthAccountPort;
  private readonly now: () => number;

  constructor(deps: MonitorServiceDeps = {}) {
    this.db = deps.db;
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.staffStatusLogMapper = deps.staffStatusLogMapper ?? new StaffStatusLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.staffLifecycleGuardPort =
      deps.staffLifecycleGuardPort ?? new FailClosedStaffLifecycleGuardStub();
    this.staffRoleInvalidationPort = deps.staffRoleInvalidationPort;
    this.accountLookupPort = deps.accountLookupPort;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Looks up an M0A account by email and computes monitor appointment eligibility.
   */
  async lookupAccountByEmail(rawInput: unknown): Promise<StaffAccountLookupResult> {
    if (!this.accountLookupPort) {
      throw new ApiError('Account lookup port is not ready', 503, 'GUARD_NOT_READY');
    }

    const email = parseEmailLookupInput(rawInput);
    const account = await this.accountLookupPort.findByEmail(email);
    if (!account || account.accountStatus === 'DEACTIVATED') {
      return { found: false, eligibility: 'NOT_FOUND' };
    }

    const emailMasked = maskEmailAddress(account.email);
    if (account.accountStatus !== 'ACTIVE') {
      return {
        found: true,
        eligibility: 'ACCOUNT_BANNED',
        accountId: account.id,
        emailMasked,
      };
    }

    const existing = await this.monitorProfileMapper.findByAccountId(account.id);
    if (existing) {
      const eligibility =
        existing.status === 'ACTIVE'
          ? 'ALREADY_ACTIVE_MONITOR'
          : existing.status === 'HANDOVER_FROZEN'
            ? 'HANDOVER_FROZEN'
            : 'ELIGIBLE_REHIRE';
      return {
        found: true,
        eligibility,
        accountId: account.id,
        emailMasked,
        displayName: existing.displayName,
        existingProfileId: existing.id,
      };
    }

    return {
      found: true,
      eligibility: 'ELIGIBLE',
      accountId: account.id,
      emailMasked,
    };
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
    const targetAccountId = input.accountEmail
      ? await resolveActiveAccountIdByEmail(this.accountLookupPort, input.accountEmail)
      : input.accountId!;

    return this.runTx(async (client) => {
      const existing = await this.monitorProfileMapper.findByAccountId(targetAccountId, client);
      if (existing && existing.status !== 'RESIGNED') {
        throw new ApiError(
          'An active or frozen monitor profile already exists for this account',
          409,
          'MONITOR_ACCOUNT_ALREADY_EXISTS'
        );
      }

      // Re-appointment reuses the existing RESIGNED row in place. Inserting a new row
      // would violate the one-profile-per-account constraint (23505) and lose history.
      const reappointmentSource =
        existing && existing.status === 'RESIGNED' ? existing : null;
      const now = new Date(this.now());

      const saved = reappointmentSource
        ? await this.monitorProfileMapper.update(
            reappointmentSource.id,
            {
              status: 'ACTIVE',
              displayName: input.displayName,
              phone: input.phone ?? null,
              wechatQrKey: input.wechatQrKey ?? null,
              appointedBy: actorAccountId,
              appointedAt: now,
              resignedAt: null,
              resignedBy: null,
              handoverFrozenAt: null,
              handoverExpiresAt: null,
            },
            client
          )
        : await this.monitorProfileMapper.create(
            {
              accountId: targetAccountId,
              status: 'ACTIVE',
              displayName: input.displayName,
              phone: input.phone ?? null,
              wechatQrKey: input.wechatQrKey ?? null,
              appointedBy: actorAccountId,
              appointedAt: now,
            },
            client
          );

      if (!saved) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      await this.staffStatusLogMapper.append(
        {
          entityType: 'MONITOR',
          entityId: saved.id,
          fromStatus: reappointmentSource ? 'RESIGNED' : null,
          toStatus: 'ACTIVE',
          triggerSource: reappointmentSource ? 'MONITOR_REAPPOINTED' : 'MONITOR_APPOINTED',
          actorAccountId,
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: reappointmentSource ? 'MONITOR_REAPPOINTED' : 'MONITOR_APPOINTED',
          targetType: 'monitor_profile',
          targetId: saved.id,
          beforeState: reappointmentSource
            ? {
                status: reappointmentSource.status,
                displayName: reappointmentSource.displayName,
              }
            : null,
          afterState: reappointmentSource
            ? { status: saved.status, displayName: saved.displayName }
            : {
                accountId: saved.accountId,
                displayName: saved.displayName,
                status: saved.status,
              },
          traceId: traceId ?? null,
        },
        client
      );

      return saved;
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
   * Updates the WeChat QR for the caller's own monitor profile, auto-creating an ACTIVE
   * monitor profile for admin accounts that do not have one yet.
   */
  async updateOwnQr(
    actorAccountId: string,
    wechatQrKey: string | null,
    displayName: string,
    traceId?: string
  ): Promise<MonitorProfileRecord> {
    return this.runTx(async (client) => {
      const existing = await this.monitorProfileMapper.findByAccountId(actorAccountId, client);
      if (existing) {
        if (existing.status === 'RESIGNED') {
          throw new ApiError(
            'Resigned monitor profile is not editable',
            409,
            'MONITOR_EDIT_FORBIDDEN'
          );
        }

        const updated = await this.monitorProfileMapper.update(
          existing.id,
          { wechatQrKey },
          client
        );
        if (!updated) {
          throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
        }

        await this.auditLogMapper.append(
          {
            actorAccountId,
            module: 'M1B',
            action: 'MONITOR_QR_UPDATED',
            targetType: 'monitor_profile',
            targetId: existing.id,
            beforeState: { wechatQrKey: existing.wechatQrKey },
            afterState: { wechatQrKey: updated.wechatQrKey },
            traceId: traceId ?? null,
          },
          client
        );

        return updated;
      }

      if (wechatQrKey === null) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      const created = await this.monitorProfileMapper.create(
        {
          accountId: actorAccountId,
          status: 'ACTIVE',
          displayName,
          wechatQrKey,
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
            wechatQrKey: created.wechatQrKey,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return created;
    });
  }

  /**
   * Updates an editable monitor profile and writes field-level audit diffs for changed fields.
   */
  async updateProfile(
    actorAccountId: string,
    monitorId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<MonitorProfileRecord> {
    const parsed = UpdateMonitorProfileSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const input = parsed.data;
    const dbUpdate: UpdateMonitorProfileDbInput = {};
    if (input.displayName !== undefined) dbUpdate.displayName = input.displayName;
    if (input.phone !== undefined) dbUpdate.phone = input.phone;
    if (input.wechatQrKey !== undefined) dbUpdate.wechatQrKey = input.wechatQrKey;

    return this.runTx(async (client) => {
      const existing = await this.monitorProfileMapper.findByIdForUpdate(monitorId, client);
      if (!existing) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }
      if (existing.status === 'RESIGNED') {
        throw new ApiError(
          'Resigned monitor profile is not editable',
          409,
          'MONITOR_EDIT_FORBIDDEN'
        );
      }

      const updated = await this.monitorProfileMapper.update(monitorId, dbUpdate, client);
      if (!updated) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      const diff = AuditHelper.computeFieldDiff(
        {
          displayName: existing.displayName,
          phone: existing.phone,
          wechatQrKey: existing.wechatQrKey,
        },
        {
          displayName: updated.displayName,
          phone: updated.phone,
          wechatQrKey: updated.wechatQrKey,
        }
      );

      if (Object.keys(diff.afterState).length > 0) {
        await this.auditLogMapper.append(
          {
            actorAccountId,
            module: 'M1B',
            action: 'MONITOR_PROFILE_UPDATED',
            targetType: 'monitor_profile',
            targetId: monitorId,
            beforeState: diff.beforeState,
            afterState: diff.afterState,
            traceId: traceId ?? null,
          },
          client
        );
      }

      return updated;
    });
  }

  /**
   * Lists all non-deleted monitor profiles enriched with server-side masked account emails.
   * `emailPlaintext` is only populated when `includePlaintextEmail === true` and the account
   * email is non-empty; otherwise it is `null`. Missing port, missing account, or a failing
   * batch degrades both email fields to `null`.
   */
  async listMonitors(
    options: { includePlaintextEmail?: boolean } = {}
  ): Promise<MonitorListItemDto[]> {
    const includePlaintext = options.includePlaintextEmail === true;
    const records = await this.monitorProfileMapper.listAll();
    const accountIds = Array.from(
      new Set(
        records
          .map((record) => record.accountId)
          .filter((accountId): accountId is string => Boolean(accountId))
      )
    );

    let accounts = new Map<string, AuthAccountSummary>();
    if (accountIds.length > 0 && this.accountLookupPort) {
      try {
        accounts = await this.accountLookupPort.findByIds(accountIds);
      } catch {
        accounts = new Map();
      }
    }

    return records.map((record) => {
      const account = record.accountId ? accounts.get(record.accountId) : undefined;
      return {
        ...record,
        emailMasked: account ? maskEmailAddress(account.email) : null,
        emailPlaintext:
          includePlaintext && account && account.email && account.email.trim()
            ? account.email
            : null,
      };
    });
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
    const updated = await this.runTx(async (client) => {
      const existing = await this.monitorProfileMapper.findByIdForUpdate(monitorId, client);
      if (!existing) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }
      if (existing.isPlatformDirect === true) {
        throw new ApiError(
          'Platform direct monitor profile is protected and cannot resign',
          409,
          'MONITOR_PLATFORM_DIRECT_PROTECTED'
        );
      }
      // PRD AC-1B-24: an administrator may not resign their own monitor profile.
      // Runs before the fail-closed guard so the ban holds even while guards are unwired.
      if (existing.accountId === actorAccountId) {
        throw new ApiError(
          'Administrators cannot resign their own monitor profile',
          409,
          'MONITOR_SELF_RESIGN_FORBIDDEN'
        );
      }
      if (existing.status === 'RESIGNED') {
        throw new ApiError('Monitor is already resigned', 409, 'MONITOR_ALREADY_RESIGNED');
      }

      if (!this.staffLifecycleGuardPort.isReady()) {
        throw new ApiError('Staff lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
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
          // staff_status_logs.reason is VARCHAR(200); the full reason is retained in
          // audit_logs.afterState.reason below.
          reason: reason !== undefined ? reason.slice(0, 200) : null,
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
