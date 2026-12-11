/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, executeQuery as defaultExecuteQuery } from '@topeetop/shared-core';
import type {
  AuthAccountPort,
  AuthAccountSummary,
  ExternalAccountStatus,
} from '@topeetop/dream-core';

type AuthCoreModule = typeof import('@topeetop/auth-core');
let authCoreModulePromise: Promise<AuthCoreModule> | null = null;
function loadAuthCore(): Promise<AuthCoreModule> {
  authCoreModulePromise ??= import('@topeetop/auth-core');
  return authCoreModulePromise;
}

interface AuthCoreUserRow {
  id: string;
  email: string;
  email_confirmed_at: Date | string | null;
  banned_until: Date | string | null;
  deleted_at: Date | string | null;
  failed_login_attempts?: number | null;
}

function toOptionalDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  return value instanceof Date ? value : new Date(value);
}

function resolveAccountStatus(row: AuthCoreUserRow, nowMs: number = Date.now()): ExternalAccountStatus {
  if (toOptionalDate(row.deleted_at)) {
    return 'DEACTIVATED';
  }
  const bannedUntil = toOptionalDate(row.banned_until);
  if (bannedUntil && bannedUntil.getTime() > nowMs) {
    const failedAttempts = Number(row.failed_login_attempts ?? 0);
    return failedAttempts >= 5 ? 'LOCKED' : 'BANNED';
  }
  if (!toOptionalDate(row.email_confirmed_at)) {
    return 'UNVERIFIED';
  }
  return 'ACTIVE';
}

function mapUserRow(row: AuthCoreUserRow): AuthAccountSummary {
  const bannedUntil = toOptionalDate(row.banned_until);
  const status = resolveAccountStatus(row);
  return {
    id: row.id,
    email: row.email,
    nickname: null,
    emailConfirmedAt: toOptionalDate(row.email_confirmed_at),
    bannedUntil: status === 'BANNED' ? bannedUntil : null,
    lockedUntil: status === 'LOCKED' ? bannedUntil : null,
    deletedAt: toOptionalDate(row.deleted_at),
    accountStatus: status,
  };
}

/**
 * Worker-side AuthAccountPort adapter bridging `@topeetop/auth-core` (`UserProvider`)
 * without raw SQL inside `dream-worker`.
 */
export class WorkerAuthAccountAdapter implements Pick<AuthAccountPort, 'findByIds'> {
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
      return this.db.executeQuery(sql, params as never[]) as Promise<T[]>;
    }
    return defaultExecuteQuery(sql, params as never[]) as Promise<T[]>;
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

    const { UserProvider } = await loadAuthCore();
    const userProvider = new UserProvider({
      executeQuery: (query: string, params: unknown[] = []) =>
        this.runQuery(query, params, client),
    });

    const rowGroups: AuthCoreUserRow[][] = [];
    if (client && uniqueIds.length > 1) {
      for (const id of uniqueIds) {
        rowGroups.push((await userProvider.findUserById(id)) as AuthCoreUserRow[]);
      }
    } else {
      const resolved = (await Promise.all(
        uniqueIds.map((id) => userProvider.findUserById(id))
      )) as AuthCoreUserRow[][];
      rowGroups.push(...resolved);
    }

    for (const rows of rowGroups) {
      if (rows && rows.length > 0) {
        const mapped = mapUserRow(rows[0]);
        map.set(mapped.id, mapped);
      }
    }
    return map;
  }
}
