/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AdminAccountMapper } from '../../db/AdminAccountMapper.js';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import {
  RegistrationInviteLinkMapper,
  RegistrationInviteLinkRecord,
} from '../../db/RegistrationInviteLinkMapper.js';
import type { MonitorProfileRecord } from '../../types/teacherProfile.types.js';
import type { AuthAccountPort } from './identity.types.js';
import {
  CreateInviteLinkResultDto,
  CreateInviteLinkSchema,
  InviteActor,
  InviteLinkListItemDto,
  InviteLinkListResultDto,
  ListInviteLinksQuerySchema,
  PublicInviteCheckDto,
  UpdateInviteNoteSchema,
} from './invite.types.js';

export interface InviteLinkServiceDeps {
  db?: DatabaseService;
  inviteLinkMapper?: RegistrationInviteLinkMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  adminAccountMapper?: AdminAccountMapper;
  auditLogMapper?: AuditLogMapper;
  authAccountPort?: AuthAccountPort;
  inviteBaseUrl?: string;
  now?: () => number;
}

function generateInviteToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function buildInviteUrl(inviteToken: string, baseUrl: string): string {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  return `${normalizedBase}/register?inv=${inviteToken}`;
}

/**
 * Domain service for managing one-time registration invite links for admins and monitors.
 */
export class InviteLinkService {
  private readonly db?: DatabaseService;
  private readonly inviteLinkMapper: RegistrationInviteLinkMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly adminAccountMapper: AdminAccountMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly authAccountPort?: AuthAccountPort;
  private readonly inviteBaseUrl: string;
  private readonly now: () => number;

  constructor(deps: InviteLinkServiceDeps = {}) {
    this.db = deps.db;
    this.inviteLinkMapper = deps.inviteLinkMapper ?? new RegistrationInviteLinkMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.adminAccountMapper = deps.adminAccountMapper ?? new AdminAccountMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.authAccountPort = deps.authAccountPort;
    this.inviteBaseUrl = deps.inviteBaseUrl ?? '';
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private async assertActorAllowedForWrite(
    actor: InviteActor,
    client?: PoolClient
  ): Promise<MonitorProfileRecord | null> {
    if (actor.role === 'admin') {
      return null;
    }

    const monitor = actor.monitorProfileId
      ? await this.monitorProfileMapper.findById(actor.monitorProfileId, client)
      : await this.monitorProfileMapper.findByAccountId(actor.accountId, client);

    if (!monitor || monitor.deletedAt) {
      throw new ApiError('Monitor profile not found', 403, 'FORBIDDEN');
    }
    if (monitor.status === 'HANDOVER_FROZEN') {
      throw new ApiError(
        'Handover-frozen monitor cannot manage invite links',
        403,
        'MONITOR_HANDOVER_FROZEN'
      );
    }
    if (monitor.status !== 'ACTIVE') {
      throw new ApiError('Monitor profile is not active', 403, 'FORBIDDEN');
    }

    return monitor;
  }

  /**
   * Public read-only inspection of an invite token.
   * Never selects or returns internal_note or creator/registrant PII.
   */
  async inspectInviteTokenPublic(token: string): Promise<PublicInviteCheckDto> {
    const trimmed = token.trim();
    if (!trimmed) {
      throw new ApiError('Invite link not found', 404, 'INVITE_LINK_NOT_FOUND');
    }

    const record = await this.inviteLinkMapper.findByTokenForPublic(trimmed);
    if (!record) {
      throw new ApiError('Invite link not found', 404, 'INVITE_LINK_NOT_FOUND');
    }

    return {
      valid: record.status === 'UNUSED',
      status: record.status,
      targetRoleHint: record.targetRoleHint,
      defaultLocale: record.targetRoleHint === 'teacher' ? 'en-US' : 'zh-CN',
    };
  }

  /**
   * Creates a one-time registration invite link with a 32-char CSPRNG token.
   */
  async createInviteLink(
    actor: InviteActor,
    rawInput: unknown,
    traceId?: string
  ): Promise<CreateInviteLinkResultDto> {
    const parsed = CreateInviteLinkSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const input = parsed.data;
    const inviteToken = generateInviteToken();

    return this.runTx(async (client) => {
      const monitor = await this.assertActorAllowedForWrite(actor, client);

      const created = await this.inviteLinkMapper.create(
        {
          inviteToken,
          targetRoleHint: input.targetRoleHint,
          internalNote: input.internalNote,
          createdByAccountId: actor.accountId,
          createdByMonitorId: monitor ? monitor.id : null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M0A',
          action: 'INVITE_LINK_CREATED',
          targetType: 'registration_invite_link',
          targetId: created.id,
          beforeState: null,
          afterState: {
            targetRoleHint: created.targetRoleHint,
            status: created.status,
            createdByMonitorId: created.createdByMonitorId,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return {
        id: created.id,
        inviteToken: created.inviteToken,
        inviteUrl: buildInviteUrl(created.inviteToken, this.inviteBaseUrl),
        targetRoleHint: created.targetRoleHint,
        internalNote: created.internalNote,
        status: 'UNUSED',
        createdAt: created.createdAt,
      };
    });
  }

  /**
   * Server-side paginated invite link list.
   * Admins see all links with creator names; monitors only see links they created.
   */
  async listInviteLinks(
    actor: InviteActor,
    rawQuery: unknown
  ): Promise<InviteLinkListResultDto> {
    const parsed = ListInviteLinksQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const query = parsed.data;
    const paged = await this.inviteLinkMapper.findPaged({
      page: query.page,
      pageSize: query.pageSize,
      status: query.status,
      targetRoleHint: query.targetRoleHint,
      q: query.q,
      ...(actor.role === 'monitor' ? { createdByAccountId: actor.accountId } : {}),
    });

    const registeredAccountIds = Array.from(
      new Set(
        paged.items
          .map((item) => item.registeredAccountId)
          .filter((accountId): accountId is string => Boolean(accountId))
      )
    );

    let liveEmailByAccountId = new Map<string, string>();
    if (this.authAccountPort && registeredAccountIds.length > 0) {
      try {
        const accounts = await this.authAccountPort.findByIds(registeredAccountIds);
        const mapped = new Map<string, string>();
        for (const [accountId, account] of accounts.entries()) {
          if (account.email && account.email.trim().length > 0) {
            mapped.set(accountId, account.email);
          }
        }
        liveEmailByAccountId = mapped;
      } catch {
        // Degrade gracefully to registration-time email snapshot if auth lookup fails.
        liveEmailByAccountId = new Map<string, string>();
      }
    }

    const creatorNameByAccountId = await this.resolveCreatorNames(paged.items);

    const items: InviteLinkListItemDto[] = paged.items.map((item) => {
      const liveEmail = item.registeredAccountId
        ? liveEmailByAccountId.get(item.registeredAccountId)
        : undefined;

      return {
        id: item.id,
        inviteToken: item.inviteToken,
        inviteUrl: buildInviteUrl(item.inviteToken, this.inviteBaseUrl),
        targetRoleHint: item.targetRoleHint,
        internalNote: item.internalNote,
        status: item.status,
        createdByAccountId: item.createdByAccountId,
        createdByMonitorId: item.createdByMonitorId,
        createdByName: creatorNameByAccountId.get(item.createdByAccountId) ?? null,
        registeredAccountId: item.registeredAccountId,
        registeredEmail: liveEmail ?? item.registeredEmail,
        registeredNickname: item.registeredNickname,
        teacherProfileId: item.teacherProfileId,
        usedAt: item.usedAt,
        revokedByAccountId: item.revokedByAccountId,
        revokedAt: item.revokedAt,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      };
    });

    return {
      items,
      total: paged.total,
      page: paged.page,
      pageSize: paged.pageSize,
    };
  }

  private async resolveCreatorNames(
    items: RegistrationInviteLinkRecord[]
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const monitorIds = Array.from(
      new Set(
        items
          .map((item) => item.createdByMonitorId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const adminAccountIds = Array.from(
      new Set(
        items
          .filter((item) => !item.createdByMonitorId)
          .map((item) => item.createdByAccountId)
      )
    );

    if (monitorIds.length > 0 && typeof this.monitorProfileMapper.findById === 'function') {
      await Promise.all(
        monitorIds.map(async (monitorId) => {
          const monitor = await this.monitorProfileMapper.findById(monitorId);
          if (monitor?.displayName) {
            names.set(monitor.accountId, monitor.displayName);
          }
        })
      );
    }

    if (adminAccountIds.length > 0 && typeof this.adminAccountMapper.findByAccountId === 'function') {
      await Promise.all(
        adminAccountIds.map(async (accountId) => {
          if (names.has(accountId)) {
            return;
          }
          const admin = await this.adminAccountMapper.findByAccountId(accountId);
          if (admin?.displayName) {
            names.set(accountId, admin.displayName);
          }
        })
      );
    }

    return names;
  }

  /**
   * Updates internal_note for an UNUSED or USED invite link.
   * REVOKED links are read-only (409 INVITE_LINK_REVOKED).
   */
  async updateInternalNote(
    actor: InviteActor,
    id: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<RegistrationInviteLinkRecord> {
    const parsed = UpdateInviteNoteSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const nextNote = parsed.data.internalNote;

    return this.runTx(async (client) => {
      await this.assertActorAllowedForWrite(actor, client);

      const existing = await this.inviteLinkMapper.findByIdForUpdate(id, client);
      if (!existing) {
        throw new ApiError('Invite link not found', 404, 'INVITE_LINK_NOT_FOUND');
      }
      if (actor.role === 'monitor' && existing.createdByAccountId !== actor.accountId) {
        throw new ApiError('Monitors can only edit their own invite links', 403, 'FORBIDDEN');
      }
      if (existing.status === 'REVOKED') {
        throw new ApiError('Revoked invite link cannot be edited', 409, 'INVITE_LINK_REVOKED');
      }

      if (existing.internalNote === nextNote) {
        return existing;
      }

      const updated = await this.inviteLinkMapper.updateNote(id, nextNote, client);
      if (!updated) {
        throw new ApiError('Revoked invite link cannot be edited', 409, 'INVITE_LINK_REVOKED');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M0A',
          action: 'INVITE_LINK_NOTE_UPDATED',
          targetType: 'registration_invite_link',
          targetId: id,
          beforeState: { internalNote: existing.internalNote },
          afterState: { internalNote: updated.internalNote },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }

  /**
   * Revokes an UNUSED invite link with row-level lock and claim-lease conflict protection.
   */
  async revokeInviteLink(
    actor: InviteActor,
    id: string,
    traceId?: string
  ): Promise<RegistrationInviteLinkRecord> {
    return this.runTx(async (client) => {
      await this.assertActorAllowedForWrite(actor, client);

      const existing = await this.inviteLinkMapper.findByIdForUpdate(id, client);
      if (!existing) {
        throw new ApiError('Invite link not found', 404, 'INVITE_LINK_NOT_FOUND');
      }
      if (actor.role === 'monitor' && existing.createdByAccountId !== actor.accountId) {
        throw new ApiError('Monitors can only revoke their own invite links', 403, 'FORBIDDEN');
      }
      if (existing.status === 'USED') {
        throw new ApiError('Used invite link cannot be revoked', 409, 'INVITE_LINK_ALREADY_USED');
      }
      if (existing.status === 'REVOKED') {
        throw new ApiError('Invite link is already revoked', 409, 'INVITE_LINK_REVOKED');
      }
      if (existing.claimingExpiresAt && existing.claimingExpiresAt.getTime() >= this.now()) {
        throw new ApiError(
          'Invite link registration is currently in progress',
          409,
          'INVITE_LINK_IN_PROGRESS'
        );
      }

      const updated = await this.inviteLinkMapper.revoke(id, actor.accountId, client);
      if (!updated) {
        throw new ApiError(
          'Invite link registration is currently in progress',
          409,
          'INVITE_LINK_IN_PROGRESS'
        );
      }

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M0A',
          action: 'INVITE_LINK_REVOKED',
          targetType: 'registration_invite_link',
          targetId: id,
          beforeState: { status: existing.status },
          afterState: {
            status: updated.status,
            revokedByAccountId: updated.revokedByAccountId,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }
}
