/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import {
  RegistrationInviteLinkMapper,
  RegistrationInviteLinkRecord,
} from '../../db/RegistrationInviteLinkMapper.js';
import { StaffStatusLogMapper } from '../../db/StaffStatusLogMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import type { StaffRoleInvalidationPort } from '../teacher/teacher.types.js';
import type { AuthAccountPort } from './identity.types.js';
import {
  AuthSignupPort,
  AuthSignupResult,
  InviteRegistrationResultDto,
  RegisterWithInviteInput,
  RegisterWithInviteSchema,
} from './invite.types.js';

export interface InviteRegistrationLogger {
  error(payload: Record<string, unknown>): void;
  warn?(payload: Record<string, unknown>): void;
}

export interface InviteRegistrationOrchestratorDeps {
  db?: DatabaseService;
  inviteLinkMapper?: RegistrationInviteLinkMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  staffStatusLogMapper?: StaffStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  authAccountPort?: AuthAccountPort;
  authSignupPort?: AuthSignupPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  logger?: InviteRegistrationLogger;
}

const defaultLogger: InviteRegistrationLogger = {
  error(payload) {
    console.error(payload);
  },
  warn(payload) {
    console.warn(payload);
  },
};

/**
 * Orchestrates invite-based registration with a three-phase, two-short-transaction
 * atomic claim lease to prevent double-claim races and nested PG pool deadlocks.
 */
export class InviteRegistrationOrchestrator {
  private readonly db?: DatabaseService;
  private readonly inviteLinkMapper: RegistrationInviteLinkMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly staffStatusLogMapper: StaffStatusLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly authAccountPort?: AuthAccountPort;
  private readonly authSignupPort?: AuthSignupPort;
  private readonly staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  private readonly logger: InviteRegistrationLogger;

  constructor(deps: InviteRegistrationOrchestratorDeps = {}) {
    this.db = deps.db;
    this.inviteLinkMapper = deps.inviteLinkMapper ?? new RegistrationInviteLinkMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.staffStatusLogMapper = deps.staffStatusLogMapper ?? new StaffStatusLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.authAccountPort = deps.authAccountPort;
    this.authSignupPort = deps.authSignupPort;
    this.staffRoleInvalidationPort = deps.staffRoleInvalidationPort;
    this.logger = deps.logger ?? defaultLogger;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Resolves the responsible monitor for a newly registered teacher.
   * Falls back to the unique platform-direct admin monitor profile if the creator monitor
   * is missing, deleted, frozen, resigned, or has an inactive M0A account.
   */
  private async resolveMonitorForNewTeacher(
    createdByMonitorId: string | null,
    client: PoolClient
  ): Promise<{ monitorProfileId: string; fallbackToPlatformDirect: boolean }> {
    if (createdByMonitorId) {
      const monitor = await this.monitorProfileMapper.findById(createdByMonitorId, client);
      if (monitor && monitor.deletedAt === null && monitor.status === 'ACTIVE') {
        let monitorAccountActive = true;
        if (this.authAccountPort) {
          const accounts = await this.authAccountPort.findByIds([monitor.accountId], client);
          const account = accounts.get(monitor.accountId);
          monitorAccountActive = account?.accountStatus === 'ACTIVE';
        }
        if (monitorAccountActive) {
          return { monitorProfileId: monitor.id, fallbackToPlatformDirect: false };
        }
      }
    }

    const platformDirect = await this.monitorProfileMapper.findPlatformDirect(client);
    if (!platformDirect) {
      throw new ApiError(
        'Platform direct monitor profile is missing',
        500,
        'PLATFORM_DIRECT_MONITOR_MISSING'
      );
    }

    return { monitorProfileId: platformDirect.id, fallbackToPlatformDirect: true };
  }

  private async finalizeInTx(
    claimed: RegistrationInviteLinkRecord,
    claimingToken: string,
    input: RegisterWithInviteInput,
    signupResult: AuthSignupResult,
    traceId?: string
  ): Promise<{ teacherProfileId: string | null }> {
    return this.runTx(async (client) => {
      const existingById = await this.inviteLinkMapper.findByIdForUpdate(claimed.id, client);
      if (
        existingById &&
        existingById.status === 'USED' &&
        existingById.registeredAccountId === signupResult.accountId
      ) {
        return { teacherProfileId: existingById.teacherProfileId };
      }

      let teacherProfileId: string | null = null;

      if (claimed.targetRoleHint === 'teacher') {
        const { monitorProfileId, fallbackToPlatformDirect } =
          await this.resolveMonitorForNewTeacher(claimed.createdByMonitorId, client);

        const createdTeacher = await this.teacherProfileMapper.create(
          {
            accountId: signupResult.accountId,
            status: 'INACTIVE',
            displayName: input.nickname,
            monitorProfileId,
            currentPriceTierId: null,
            introZh: '',
            introEn: '',
          },
          client
        );
        teacherProfileId = createdTeacher.id;

        await this.staffStatusLogMapper.append(
          {
            entityType: 'TEACHER',
            entityId: createdTeacher.id,
            fromStatus: null,
            toStatus: 'INACTIVE',
            triggerSource: 'INVITE_TEACHER_SIGNUP',
            actorAccountId: signupResult.accountId,
            metadata: {
              inviteLinkId: claimed.id,
              fallbackToPlatformDirect,
            },
            traceId: traceId ?? null,
          },
          client
        );

        await this.auditLogMapper.append(
          {
            actorAccountId: signupResult.accountId,
            module: 'M0A',
            action: 'INVITE_TEACHER_REGISTERED',
            targetType: 'teacher_profile',
            targetId: createdTeacher.id,
            beforeState: null,
            afterState: {
              accountId: signupResult.accountId,
              status: 'INACTIVE',
              monitorProfileId,
              inviteLinkId: claimed.id,
              fallbackToPlatformDirect,
            },
            traceId: traceId ?? null,
          },
          client
        );
      }

      const marked = await this.inviteLinkMapper.markUsed(
        claimed.id,
        {
          claimingToken,
          registeredAccountId: signupResult.accountId,
          registeredEmail: input.email,
          registeredNickname: input.nickname,
          teacherProfileId,
        },
        client
      );
      if (!marked) {
        throw new Error('Failed to mark invite link as USED');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId: signupResult.accountId,
          module: 'M0A',
          action: 'INVITE_LINK_USED',
          targetType: 'registration_invite_link',
          targetId: claimed.id,
          beforeState: { status: 'UNUSED' },
          afterState: {
            status: 'USED',
            registeredAccountId: signupResult.accountId,
            teacherProfileId,
            targetRoleHint: claimed.targetRoleHint,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return { teacherProfileId };
    });
  }

  /**
   * Registers a new user via a one-time invite link.
   * Phase 1: short atomic claim lease (30s).
   * Phase 2: external email pre-check and signup (no DB lock held).
   * Phase 3: short dream.* transaction finalizing invite + optional INACTIVE teacher profile.
   */
  async registerWithInvite(
    token: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<InviteRegistrationResultDto> {
    const trimmedToken = token.trim();
    if (!trimmedToken) {
      throw new ApiError('Invite link not found', 404, 'INVITE_LINK_NOT_FOUND');
    }

    const parsed = RegisterWithInviteSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    if (!this.authSignupPort) {
      throw new ApiError('Auth signup port is not ready', 503, 'GUARD_NOT_READY');
    }

    const input = parsed.data;
    const claimingToken = crypto.randomBytes(16).toString('hex');

    // Phase 1: acquire short 30s claim lease and release DB connection immediately.
    const claimed = await this.inviteLinkMapper.tryAcquireClaim(trimmedToken, claimingToken);
    if (!claimed) {
      const existing = await this.inviteLinkMapper.findByToken(trimmedToken);
      if (!existing) {
        throw new ApiError('Invite link not found', 404, 'INVITE_LINK_NOT_FOUND');
      }
      if (existing.status === 'USED') {
        throw new ApiError('Invite link has already been used', 409, 'INVITE_LINK_ALREADY_USED');
      }
      if (existing.status === 'REVOKED') {
        throw new ApiError('Invite link has been revoked', 409, 'INVITE_LINK_REVOKED');
      }
      throw new ApiError(
        'Invite link registration is currently in progress',
        409,
        'INVITE_LINK_IN_PROGRESS'
      );
    }

    // Phase 2: run pre-check and auth signup outside any transaction.
    let signupResult: AuthSignupResult;
    try {
      if (this.authAccountPort) {
        const existingAccount = await this.authAccountPort.findByEmail(input.email);
        if (existingAccount) {
          throw new ApiError('Email is already registered', 409, 'EMAIL_ALREADY_EXISTS');
        }
      }

      signupResult = await this.authSignupPort.signup({
        nickname: input.nickname,
        email: input.email,
        password: input.password,
        verificationCode: input.verificationCode,
        gender: input.gender,
        agreements: input.agreements,
      });
    } catch (err: unknown) {
      try {
        await this.inviteLinkMapper.releaseClaim(claimed.id, claimingToken);
      } catch (releaseErr: unknown) {
        this.logger.warn?.({
          event: 'INVITE_CLAIM_RELEASE_FAILED',
          inviteLinkId: claimed.id,
          error: releaseErr instanceof Error ? releaseErr.message : String(releaseErr),
          traceId: traceId ?? null,
        });
      }
      throw err;
    }

    // Phase 3: short dream.* transaction with 1 idempotent compensation retry.
    let finalized: { teacherProfileId: string | null } | null = null;
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        finalized = await this.finalizeInTx(claimed, claimingToken, input, signupResult, traceId);
        break;
      } catch (err: unknown) {
        lastError = err;
      }
    }

    if (!finalized) {
      this.logger.error({
        event: 'INVITE_REGISTER_POST_SIGNUP_COMMIT_FAILED',
        inviteLinkId: claimed.id,
        accountId: signupResult.accountId,
        targetRoleHint: claimed.targetRoleHint,
        error: lastError instanceof Error ? lastError.message : String(lastError),
        traceId: traceId ?? null,
      });
      throw new ApiError(
        'Account created but invite finalization failed',
        500,
        'INVITE_REGISTRATION_FINALIZE_FAILED'
      );
    }

    if (this.staffRoleInvalidationPort) {
      try {
        await this.staffRoleInvalidationPort.invalidateAccounts([signupResult.accountId]);
      } catch (err: unknown) {
        this.logger.warn?.({
          event: 'STAFF_ROLE_INVALIDATION_FAILED',
          accountId: signupResult.accountId,
          error: err instanceof Error ? err.message : String(err),
          traceId: traceId ?? null,
        });
      }
    }

    return {
      accountId: signupResult.accountId,
      email: signupResult.email || input.email,
      nickname: signupResult.nickname || input.nickname,
      targetRoleHint: claimed.targetRoleHint,
      defaultLocale: claimed.targetRoleHint === 'teacher' ? 'en-US' : 'zh-CN',
      teacherProfileId: finalized.teacherProfileId,
    };
  }
}
