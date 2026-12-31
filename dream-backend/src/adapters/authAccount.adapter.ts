/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  DatabaseService,
  executeQuery as defaultExecuteQuery,
} from '@topeetop/shared-core';
import { SessionProvider, UserProvider } from '@topeetop/auth-core';
import { RefreshTokenProvider } from '@topeetop/security-core';
import type {
  AuthAccountPort,
  AuthAccountSummary,
  ExternalAccountStatus,
  StaffAccountCheckPort,
  StaffAccountCheckResult,
} from '@topeetop/dream-core';
import {
  AdminAccountMapper,
  MonitorProfileMapper,
  TeacherProfileMapper,
} from '@topeetop/dream-core';

interface AuthCoreUserRow {
  id: string;
  email: string;
  email_confirmed_at: Date | string | null;
  banned_until: Date | string | null;
  deleted_at: Date | string | null;
  failed_login_attempts?: number | null;
  created_at?: Date | string | null;
  raw_user_meta_data?: { nickname?: unknown } | null;
}

function toOptionalDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  return value instanceof Date ? value : new Date(value);
}

function resolveAccountStatus(row: AuthCoreUserRow, nowMs: number = Date.now()): ExternalAccountStatus {
  const deletedAt = toOptionalDate(row.deleted_at);
  if (deletedAt) {
    return 'DEACTIVATED';
  }
  const bannedUntil = toOptionalDate(row.banned_until);
  if (bannedUntil && bannedUntil.getTime() > nowMs) {
    const failedAttempts = Number(row.failed_login_attempts ?? 0);
    return failedAttempts >= 5 ? 'LOCKED' : 'BANNED';
  }
  const emailConfirmedAt = toOptionalDate(row.email_confirmed_at);
  if (!emailConfirmedAt) {
    return 'UNVERIFIED';
  }
  return 'ACTIVE';
}

function resolveNickname(row: AuthCoreUserRow): string | null {
  const metadata = row.raw_user_meta_data;
  if (!metadata || typeof metadata !== 'object') {
    return null;
  }
  const nickname = metadata.nickname;
  if (typeof nickname !== 'string') {
    return null;
  }
  const trimmed = nickname.trim();
  if (trimmed.length === 0) {
    return null;
  }
  // Enforce the 1-30 code point nickname contract at read time so malformed or
  // legacy metadata can never surface an overlong nickname through the API.
  return Array.from(trimmed).length <= 30 ? trimmed : null;
}

function mapUserRow(row: AuthCoreUserRow): AuthAccountSummary {
  const bannedUntil = toOptionalDate(row.banned_until);
  const status = resolveAccountStatus(row);
  return {
    id: row.id,
    email: row.email,
    nickname: resolveNickname(row),
    emailConfirmedAt: toOptionalDate(row.email_confirmed_at),
    bannedUntil: status === 'BANNED' ? bannedUntil : null,
    lockedUntil: status === 'LOCKED' ? bannedUntil : null,
    deletedAt: toOptionalDate(row.deleted_at),
    accountStatus: status,
  };
}

function pickPreferredUserRow(rows: AuthCoreUserRow[]): AuthCoreUserRow | null {
  if (rows.length === 0) {
    return null;
  }
  const sorted = [...rows].sort((a, b) => {
    const aActiveRank = a.deleted_at ? 1 : 0;
    const bActiveRank = b.deleted_at ? 1 : 0;
    if (aActiveRank !== bActiveRank) {
      return aActiveRank - bActiveRank;
    }
    const aTime = toOptionalDate(a.created_at)?.getTime() ?? 0;
    const bTime = toOptionalDate(b.created_at)?.getTime() ?? 0;
    return bTime - aTime;
  });
  return sorted[0];
}

/**
 * Infrastructure adapter bridging dream-core AuthAccountPort strictly via
 * `@topeetop/auth-core` (`UserProvider`, `SessionProvider`) & `@topeetop/security-core` (`RefreshTokenProvider`),
 * keeping zero raw SQL inside `dream-backend`.
 */
export class AuthAccountAdapter implements AuthAccountPort {
  private readonly db?: DatabaseService;

  constructor(db?: DatabaseService) {
    this.db = db;
  }

  private async runQuery<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
    client?: PoolClient
  ): Promise<T[]> {
    if (client) {
      const result = await client.query(sql, params);
      return result.rows as T[];
    }
    if (this.db) {
      return this.db.executeQuery(sql, params as any[]) as Promise<T[]>;
    }
    return defaultExecuteQuery(sql, params as any[]) as Promise<T[]>;
  }

  private createUserProvider(client?: PoolClient): UserProvider {
    return new UserProvider({
      executeQuery: (query: string, params: unknown[] = []) =>
        this.runQuery(query, params, client),
    });
  }

  async findByEmail(email: string): Promise<AuthAccountSummary | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const userProvider = this.createUserProvider();
    const rows = (await userProvider.findUserByEmailOrPhone({
      email: normalizedEmail,
    })) as AuthCoreUserRow[];

    const preferred = pickPreferredUserRow(rows);
    return preferred ? mapUserRow(preferred) : null;
  }

  async findById(accountId: string, client?: PoolClient): Promise<AuthAccountSummary | null> {
    if (!accountId) {
      return null;
    }
    const userProvider = this.createUserProvider(client);
    const rows = (await userProvider.findUserById(accountId)) as AuthCoreUserRow[];
    if (!rows || rows.length === 0) {
      return null;
    }
    return mapUserRow(rows[0]);
  }

  async findByIds(
    accountIds: string[],
    client?: PoolClient
  ): Promise<Map<string, AuthAccountSummary>> {
    const map = new Map<string, AuthAccountSummary>();
    const uniqueIds = Array.from(new Set(accountIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      return map;
    }

    const userProvider = this.createUserProvider(client);
    const rowGroups: AuthCoreUserRow[][] = [];
    if (client && uniqueIds.length > 1) {
      for (const id of uniqueIds) {
        try {
          rowGroups.push((await userProvider.findUserById(id)) as AuthCoreUserRow[]);
        } catch {
          // A single failing account lookup degrades to "no account" without
          // dropping emailMasked for the rest of the list.
        }
      }
    } else {
      const results = await Promise.allSettled(
        uniqueIds.map((id) => userProvider.findUserById(id))
      );
      for (const result of results) {
        if (result.status === 'fulfilled') {
          rowGroups.push(result.value as AuthCoreUserRow[]);
        }
      }
    }

    for (const rows of rowGroups) {
      if (rows && rows.length > 0) {
        const mapped = mapUserRow(rows[0]);
        map.set(mapped.id, mapped);
      }
    }
    return map;
  }

  async deactivateAccountAndRevokeSessions(accountId: string, client?: PoolClient): Promise<void> {
    const executeQuery = (query: string, params: unknown[] = []) =>
      this.runQuery(query, params, client);

    const userProvider = new UserProvider({ executeQuery });
    const sessionProvider = new SessionProvider({ executeQuery });
    const refreshTokenProvider = new RefreshTokenProvider({ executeQuery });

    await userProvider.softDeleteUser(accountId);
    await sessionProvider.deleteSessionsByUserId(accountId);
    await refreshTokenProvider.deleteRefreshTokensByUserId({ userId: accountId });
  }
}

/**
 * StaffAccountCheckPort adapter checking auth-core user existence and dream staff/admin tables.
 */
export class AuthStaffAccountCheckAdapter implements StaffAccountCheckPort {
  private readonly authAccountAdapter: AuthAccountAdapter;
  private readonly adminAccountMapper: AdminAccountMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;

  constructor(db?: DatabaseService) {
    this.authAccountAdapter = new AuthAccountAdapter(db);
    this.adminAccountMapper = new AdminAccountMapper(db);
    this.monitorProfileMapper = new MonitorProfileMapper(db);
    this.teacherProfileMapper = new TeacherProfileMapper(db);
  }

  async checkEmailForTrialClaim(
    email: string,
    client?: PoolClient
  ): Promise<StaffAccountCheckResult> {
    const account = await this.authAccountAdapter.findByEmail(email);
    if (!account || account.accountStatus === 'DEACTIVATED') {
      return { accountId: null, isForbiddenStaff: false, accountStatus: 'DEACTIVATED' };
    }

    if (account.accountStatus !== 'ACTIVE') {
      return {
        accountId: account.id,
        isForbiddenStaff: false,
        accountStatus: account.accountStatus,
      };
    }

    const [admin, monitor, teacher] = await Promise.all([
      this.adminAccountMapper.findByAccountId(account.id, client),
      this.monitorProfileMapper.findByAccountId(account.id, client),
      this.teacherProfileMapper.findByAccountId(account.id, client),
    ]);

    const hasActiveAdmin = admin !== null && admin.status === 'ACTIVE';
    const hasStaffMonitor =
      monitor !== null && monitor.deletedAt === null && monitor.status !== 'RESIGNED';
    const hasStaffTeacher =
      teacher !== null && teacher.deletedAt === null && teacher.resignedAt === null;

    if (hasActiveAdmin || hasStaffMonitor || hasStaffTeacher) {
      return {
        accountId: account.id,
        isForbiddenStaff: true,
        reason: 'Cannot claim trial profile to an active or frozen staff/admin account',
        accountStatus: account.accountStatus,
      };
    }

    return {
      accountId: account.id,
      isForbiddenStaff: false,
      accountStatus: account.accountStatus,
    };
  }
}
