/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';

export type InviteTargetRoleHint = 'parent' | 'teacher';

export type InviteLinkStatus = 'UNUSED' | 'USED' | 'REVOKED';

export interface RegistrationInviteLinkRow extends QueryResultRow {
  id: string;
  invite_token: string;
  target_role_hint: InviteTargetRoleHint;
  internal_note: string;
  created_by_account_id: string;
  created_by_monitor_id: string | null;
  status: InviteLinkStatus;
  claiming_token: string | null;
  claiming_expires_at: Date | string | null;
  registered_account_id: string | null;
  registered_email: string | null;
  registered_nickname: string | null;
  teacher_profile_id: string | null;
  used_at: Date | string | null;
  revoked_by_account_id: string | null;
  revoked_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface RegistrationInviteLinkRecord {
  id: string;
  inviteToken: string;
  targetRoleHint: InviteTargetRoleHint;
  internalNote: string;
  createdByAccountId: string;
  createdByMonitorId: string | null;
  status: InviteLinkStatus;
  claimingToken: string | null;
  claimingExpiresAt: Date | null;
  registeredAccountId: string | null;
  registeredEmail: string | null;
  registeredNickname: string | null;
  teacherProfileId: string | null;
  usedAt: Date | null;
  revokedByAccountId: string | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InviteLinkTokenLookupRecord {
  id: string;
  inviteToken: string;
  targetRoleHint: InviteTargetRoleHint;
  createdByAccountId: string;
  createdByMonitorId: string | null;
  status: InviteLinkStatus;
  claimingToken: string | null;
  claimingExpiresAt: Date | null;
  registeredAccountId: string | null;
  registeredEmail: string | null;
  registeredNickname: string | null;
  teacherProfileId: string | null;
  usedAt: Date | null;
  revokedByAccountId: string | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicInviteLinkRecord {
  id: string;
  status: InviteLinkStatus;
  targetRoleHint: InviteTargetRoleHint;
}

export interface CreateInviteLinkDbInput {
  id?: string;
  inviteToken: string;
  targetRoleHint: InviteTargetRoleHint;
  internalNote: string;
  createdByAccountId: string;
  createdByMonitorId?: string | null;
}

export interface MarkInviteUsedDbInput {
  claimingToken?: string | null;
  registeredAccountId: string;
  registeredEmail: string;
  registeredNickname: string;
  teacherProfileId?: string | null;
}

export interface InviteLinkPagedFilters {
  status?: InviteLinkStatus | 'ALL';
  targetRoleHint?: InviteTargetRoleHint;
  q?: string;
  createdByAccountId?: string;
  page: number;
  pageSize: number;
}

export interface InviteLinkPagedResult {
  items: RegistrationInviteLinkRecord[];
  total: number;
  page: number;
  pageSize: number;
}

interface InviteLinkTokenLookupRow extends QueryResultRow {
  id: string;
  invite_token: string;
  target_role_hint: InviteTargetRoleHint;
  created_by_account_id: string;
  created_by_monitor_id: string | null;
  status: InviteLinkStatus;
  claiming_token: string | null;
  claiming_expires_at: Date | string | null;
  registered_account_id: string | null;
  registered_email: string | null;
  registered_nickname: string | null;
  teacher_profile_id: string | null;
  used_at: Date | string | null;
  revoked_by_account_id: string | null;
  revoked_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface PublicInviteLinkRow extends QueryResultRow {
  id: string;
  status: InviteLinkStatus;
  target_role_hint: InviteTargetRoleHint;
}

interface CountRow extends QueryResultRow {
  total: string | number;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toOptionalDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  return toDate(value);
}

function mapRowToInviteLinkRecord(row: RegistrationInviteLinkRow): RegistrationInviteLinkRecord {
  return {
    id: row.id,
    inviteToken: row.invite_token,
    targetRoleHint: row.target_role_hint,
    internalNote: row.internal_note,
    createdByAccountId: row.created_by_account_id,
    createdByMonitorId: row.created_by_monitor_id ?? null,
    status: row.status,
    claimingToken: row.claiming_token ?? null,
    claimingExpiresAt: toOptionalDate(row.claiming_expires_at),
    registeredAccountId: row.registered_account_id ?? null,
    registeredEmail: row.registered_email ?? null,
    registeredNickname: row.registered_nickname ?? null,
    teacherProfileId: row.teacher_profile_id ?? null,
    usedAt: toOptionalDate(row.used_at),
    revokedByAccountId: row.revoked_by_account_id ?? null,
    revokedAt: toOptionalDate(row.revoked_at),
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

function mapRowToTokenLookupRecord(row: InviteLinkTokenLookupRow): InviteLinkTokenLookupRecord {
  return {
    id: row.id,
    inviteToken: row.invite_token,
    targetRoleHint: row.target_role_hint,
    createdByAccountId: row.created_by_account_id,
    createdByMonitorId: row.created_by_monitor_id ?? null,
    status: row.status,
    claimingToken: row.claiming_token ?? null,
    claimingExpiresAt: toOptionalDate(row.claiming_expires_at),
    registeredAccountId: row.registered_account_id ?? null,
    registeredEmail: row.registered_email ?? null,
    registeredNickname: row.registered_nickname ?? null,
    teacherProfileId: row.teacher_profile_id ?? null,
    usedAt: toOptionalDate(row.used_at),
    revokedByAccountId: row.revoked_by_account_id ?? null,
    revokedAt: toOptionalDate(row.revoked_at),
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

export class RegistrationInviteLinkMapper extends BaseMapper<RegistrationInviteLinkRow> {
  protected readonly tableName = 'registration_invite_links';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Creates a one-time registration invite link record.
   */
  async create(
    data: CreateInviteLinkDbInput,
    client?: PoolClient
  ): Promise<RegistrationInviteLinkRecord> {
    const id = data.id || generateShortUuid();
    const createdByMonitorId = data.createdByMonitorId ?? null;

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        invite_token,
        target_role_hint,
        internal_note,
        created_by_account_id,
        created_by_monitor_id,
        status,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, 'UNUSED', NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      data.inviteToken,
      data.targetRoleHint,
      data.internalNote,
      data.createdByAccountId,
      createdByMonitorId,
    ];

    const row = await this.executeQuerySingle<RegistrationInviteLinkRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create registration invite link record: no row returned');
    }

    return mapRowToInviteLinkRecord(row);
  }

  /**
   * Finds a registration invite link by ID (staff/internal use).
   */
  async findById(
    id: string,
    client?: PoolClient
  ): Promise<RegistrationInviteLinkRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<RegistrationInviteLinkRow>(sql, [id], client);
    return row ? mapRowToInviteLinkRecord(row) : null;
  }

  /**
   * Finds a registration invite link by ID with row-level lock (FOR UPDATE).
   */
  async findByIdForUpdate(
    id: string,
    client: PoolClient
  ): Promise<RegistrationInviteLinkRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1
      FOR UPDATE;
    `;

    const row = await this.executeQuerySingle<RegistrationInviteLinkRow>(sql, [id], client);
    return row ? mapRowToInviteLinkRecord(row) : null;
  }

  /**
   * Finds an invite link by token without selecting internal_note (safe against accidental leak).
   */
  async findByToken(
    inviteToken: string,
    client?: PoolClient
  ): Promise<InviteLinkTokenLookupRecord | null> {
    const sql = `
      SELECT
        id,
        invite_token,
        target_role_hint,
        created_by_account_id,
        created_by_monitor_id,
        status,
        claiming_token,
        claiming_expires_at,
        registered_account_id,
        registered_email,
        registered_nickname,
        teacher_profile_id,
        used_at,
        revoked_by_account_id,
        revoked_at,
        created_at,
        updated_at
      FROM ${this.fullTableName}
      WHERE invite_token = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<InviteLinkTokenLookupRow>(sql, [inviteToken], client);
    return row ? mapRowToTokenLookupRecord(row) : null;
  }

  /**
   * Public token verification lookup. Only selects id, status, and target_role_hint.
   */
  async findByTokenForPublic(
    inviteToken: string,
    client?: PoolClient
  ): Promise<PublicInviteLinkRecord | null> {
    const sql = `
      SELECT id, status, target_role_hint
      FROM ${this.fullTableName}
      WHERE invite_token = $1
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<PublicInviteLinkRow>(sql, [inviteToken], client);
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      status: row.status,
      targetRoleHint: row.target_role_hint,
    };
  }

  /**
   * Atomically acquires a 30-second claim lease on an UNUSED invite link.
   */
  async tryAcquireClaim(
    inviteToken: string,
    claimingToken: string,
    client?: PoolClient
  ): Promise<RegistrationInviteLinkRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET claiming_token = $1,
          claiming_expires_at = NOW() + INTERVAL '30 seconds',
          updated_at = NOW()
      WHERE invite_token = $2
        AND status = 'UNUSED'
        AND (claiming_expires_at IS NULL OR claiming_expires_at < NOW())
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<RegistrationInviteLinkRow>(
      sql,
      [claimingToken, inviteToken],
      client
    );
    return row ? mapRowToInviteLinkRecord(row) : null;
  }

  /**
   * Releases an active claim lease when pre-commit validation or signup fails.
   */
  async releaseClaim(
    id: string,
    claimingToken: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET claiming_token = NULL,
          claiming_expires_at = NULL,
          updated_at = NOW()
      WHERE id = $1
        AND claiming_token = $2
        AND status = 'UNUSED'
      RETURNING id;
    `;

    const rows = await this.executeQuery(sql, [id, claimingToken], client);
    return rows.length > 0;
  }

  /**
   * Marks an invite link as USED and clears its claim lease.
   */
  async markUsed(
    id: string,
    data: MarkInviteUsedDbInput,
    client?: PoolClient
  ): Promise<RegistrationInviteLinkRecord | null> {
    const params: unknown[] = [
      id,
      data.registeredAccountId,
      data.registeredEmail,
      data.registeredNickname,
      data.teacherProfileId ?? null,
    ];

    let claimCondition = '';
    if (data.claimingToken !== undefined && data.claimingToken !== null) {
      params.push(data.claimingToken);
      claimCondition = `AND claiming_token = $${params.length}`;
    }

    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'USED',
          claiming_token = NULL,
          claiming_expires_at = NULL,
          registered_account_id = $2,
          registered_email = $3,
          registered_nickname = $4,
          teacher_profile_id = $5,
          used_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
        AND status = 'UNUSED'
        ${claimCondition}
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<RegistrationInviteLinkRow>(sql, params, client);
    return row ? mapRowToInviteLinkRecord(row) : null;
  }

  /**
   * Updates internal_note on UNUSED or USED invite links. REVOKED links are read-only.
   */
  async updateNote(
    id: string,
    internalNote: string,
    client?: PoolClient
  ): Promise<RegistrationInviteLinkRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET internal_note = $2,
          updated_at = NOW()
      WHERE id = $1
        AND status IN ('UNUSED', 'USED')
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<RegistrationInviteLinkRow>(
      sql,
      [id, internalNote],
      client
    );
    return row ? mapRowToInviteLinkRecord(row) : null;
  }

  /**
   * Revokes an UNUSED invite link only when no active claim lease is currently held.
   */
  async revoke(
    id: string,
    revokedByAccountId: string,
    client?: PoolClient
  ): Promise<RegistrationInviteLinkRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'REVOKED',
          revoked_by_account_id = $2,
          revoked_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
        AND status = 'UNUSED'
        AND (claiming_expires_at IS NULL OR claiming_expires_at < NOW())
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<RegistrationInviteLinkRow>(
      sql,
      [id, revokedByAccountId],
      client
    );
    return row ? mapRowToInviteLinkRecord(row) : null;
  }

  /**
   * Mode C server-side paginated query with SQL filtering and optional monitor scope isolation.
   */
  async findPaged(
    filters: InviteLinkPagedFilters,
    client?: PoolClient
  ): Promise<InviteLinkPagedResult> {
    const page = Math.max(1, Math.floor(filters.page));
    const pageSize = Math.min(50, Math.max(1, Math.floor(filters.pageSize)));
    const offset = (page - 1) * pageSize;

    const conditions: string[] = [];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (filters.createdByAccountId) {
      conditions.push(`created_by_account_id = $${paramIndex++}`);
      params.push(filters.createdByAccountId);
    }

    if (filters.status && filters.status !== 'ALL') {
      conditions.push(`status = $${paramIndex++}`);
      params.push(filters.status);
    }

    if (filters.targetRoleHint) {
      conditions.push(`target_role_hint = $${paramIndex++}`);
      params.push(filters.targetRoleHint);
    }

    const trimmedQuery = filters.q?.trim();
    if (trimmedQuery) {
      conditions.push(
        `(internal_note ILIKE $${paramIndex} OR registered_email ILIKE $${paramIndex})`
      );
      params.push(`%${trimmedQuery}%`);
      paramIndex += 1;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countSql = `
      SELECT COUNT(*)::int AS total
      FROM ${this.fullTableName}
      ${whereClause};
    `;
    const countRow = await this.executeQuerySingle<CountRow>(countSql, params, client);
    const total = countRow ? Number(countRow.total) : 0;

    const listParams = [...params, pageSize, offset];
    const listSql = `
      SELECT *
      FROM ${this.fullTableName}
      ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++};
    `;
    const rows = await this.executeQuery<RegistrationInviteLinkRow>(listSql, listParams, client);

    return {
      items: rows.map(mapRowToInviteLinkRecord),
      total,
      page,
      pageSize,
    };
  }
}
