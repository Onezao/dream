/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { AdminAccountMapper, AdminAccountRow } from '../../src/db/AdminAccountMapper.js';
import { AuditLogMapper, AuditLogRow } from '../../src/db/AuditLogMapper.js';
import { MonitorProfileMapper } from '../../src/db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../src/db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../src/db/TeacherProfileMapper.js';
import { StudentProfileRow } from '../../src/types/studentProfile.types.js';
import {
  AccountLifecycleService,
  AdminGovernanceService,
  AuthAccountPort,
  AuthAccountSummary,
  IdentityContextService,
} from '../../src/modules/identity/index.js';

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function createDeferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

interface SimulatedStudentRow extends StudentProfileRow {
  status: string;
}

interface SimulatedMonitorRow {
  id: string;
  account_id: string;
  display_name: string;
  status: string;
  deleted_at: Date | null;
}

interface SimulatedTeacherRow {
  id: string;
  account_id: string | null;
  display_name: string;
  status: string;
  deleted_at: Date | null;
}

interface TxOverlay {
  txId: number;
  heldLockKeys: Set<string>;
  authAccounts: Map<string, AuthAccountSummary>;
  adminAccounts: Map<string, AdminAccountRow>;
  studentProfiles: Map<string, SimulatedStudentRow>;
  auditLogs: AuditLogRow[];
}

interface LockEntry {
  holderTxId: number;
  waiters: Array<{ txId: number; grant: () => void }>;
}

/**
 * Promise-based in-memory transactional PostgreSQL Read-Committed simulator.
 * - Enforces true mutual exclusion for `pg_advisory_xact_lock(hashtext(...))` across overlapping async txs.
 * - Buffers uncommitted writes inside each transaction (`TxOverlay`) and exposes them only after COMMIT.
 * - Always reads the latest committed snapshot overlaid with the caller's own uncommitted writes (READ COMMITTED).
 */
class InMemoryPostgresReadCommittedSimulator {
  private nextTxId = 1;
  private readonly locks = new Map<string, LockEntry>();
  private readonly activeHolders = new Map<string, number>();

  readonly authAccounts = new Map<string, AuthAccountSummary>();
  readonly adminAccounts = new Map<string, AdminAccountRow>();
  readonly studentProfiles = new Map<string, SimulatedStudentRow>();
  readonly monitorProfiles = new Map<string, SimulatedMonitorRow>();
  readonly teacherProfiles = new Map<string, SimulatedTeacherRow>();
  readonly auditLogs: AuditLogRow[] = [];

  readonly lockTimeline: Array<{ txId: number; event: 'acquire' | 'wait' | 'release'; key: string }> = [];
  private readonly lockWaitHooks = new Map<string, Array<() => void>>();

  waitForLockContention(key: string): Promise<void> {
    const entry = this.locks.get(key);
    if (entry && entry.waiters.length > 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const list = this.lockWaitHooks.get(key) ?? [];
      list.push(resolve);
      this.lockWaitHooks.set(key, list);
    });
  }

  private async acquireAdvisoryXactLock(txId: number, key: string, overlay: TxOverlay): Promise<void> {
    if (overlay.heldLockKeys.has(key)) {
      return;
    }

    const existing = this.locks.get(key);
    if (!existing) {
      this.locks.set(key, { holderTxId: txId, waiters: [] });
      overlay.heldLockKeys.add(key);
      this.recordHolderEnter(key);
      this.lockTimeline.push({ txId, event: 'acquire', key });
      return;
    }

    this.lockTimeline.push({ txId, event: 'wait', key });
    const waiters = this.lockWaitHooks.get(key);
    if (waiters) {
      this.lockWaitHooks.delete(key);
      waiters.forEach((cb) => cb());
    }

    await new Promise<void>((resolve) => {
      existing.waiters.push({ txId, grant: resolve });
    });

    overlay.heldLockKeys.add(key);
    this.recordHolderEnter(key);
    this.lockTimeline.push({ txId, event: 'acquire', key });
  }

  private recordHolderEnter(key: string): void {
    const count = (this.activeHolders.get(key) ?? 0) + 1;
    if (count > 1) {
      throw new Error(`Mutual exclusion violated for advisory lock key: ${key}`);
    }
    this.activeHolders.set(key, count);
  }

  private releaseAllLocks(txId: number, overlay: TxOverlay): void {
    for (const key of overlay.heldLockKeys) {
      const entry = this.locks.get(key);
      if (!entry || entry.holderTxId !== txId) {
        continue;
      }
      this.activeHolders.set(key, Math.max(0, (this.activeHolders.get(key) ?? 1) - 1));
      this.lockTimeline.push({ txId, event: 'release', key });

      const next = entry.waiters.shift();
      if (next) {
        entry.holderTxId = next.txId;
        next.grant();
      } else {
        this.locks.delete(key);
      }
    }
    overlay.heldLockKeys.clear();
  }

  private getEffectiveAdmins(overlay?: TxOverlay): AdminAccountRow[] {
    const merged = new Map<string, AdminAccountRow>();
    for (const [id, row] of this.adminAccounts.entries()) {
      merged.set(id, { ...row });
    }
    if (overlay) {
      for (const [id, row] of overlay.adminAccounts.entries()) {
        merged.set(id, { ...row });
      }
    }
    return Array.from(merged.values());
  }

  private getEffectiveStudents(overlay?: TxOverlay): SimulatedStudentRow[] {
    const merged = new Map<string, SimulatedStudentRow>();
    for (const [id, row] of this.studentProfiles.entries()) {
      merged.set(id, { ...row });
    }
    if (overlay) {
      for (const [id, row] of overlay.studentProfiles.entries()) {
        merged.set(id, { ...row });
      }
    }
    return Array.from(merged.values());
  }

  private getEffectiveAuth(accountId: string, overlay?: TxOverlay): AuthAccountSummary | undefined {
    const inTx = overlay?.authAccounts.get(accountId);
    if (inTx) {
      return { ...inTx };
    }
    const committed = this.authAccounts.get(accountId);
    return committed ? { ...committed } : undefined;
  }

  private commitOverlay(overlay: TxOverlay): void {
    for (const [id, row] of overlay.authAccounts.entries()) {
      this.authAccounts.set(id, { ...row });
    }
    for (const [id, row] of overlay.adminAccounts.entries()) {
      this.adminAccounts.set(id, { ...row });
    }
    for (const [id, row] of overlay.studentProfiles.entries()) {
      this.studentProfiles.set(id, { ...row });
    }
    this.auditLogs.push(...overlay.auditLogs);
  }

  private async handleQuery<R extends QueryResultRow>(
    sql: string,
    params: unknown[] = [],
    overlay?: TxOverlay
  ): Promise<R[]> {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    if (normalized.startsWith("SELECT pg_advisory_xact_lock(hashtext('dream:admin_accounts:governance'))")) {
      if (!overlay) {
        throw new Error('pg_advisory_xact_lock must run inside tx');
      }
      await this.acquireAdvisoryXactLock(overlay.txId, 'dream:admin_accounts:governance', overlay);
      return [];
    }

    if (normalized.startsWith('SELECT pg_advisory_xact_lock(hashtext($1))')) {
      if (!overlay) {
        throw new Error('pg_advisory_xact_lock must run inside tx');
      }
      await this.acquireAdvisoryXactLock(overlay.txId, String(params[0]), overlay);
      return [];
    }

    if (normalized.includes('FROM dream.admin_accounts')) {
      const rows = this.getEffectiveAdmins(overlay).filter((row) => row.deleted_at === null);
      if (normalized.includes('WHERE account_id = $1 AND status = \'ACTIVE\'')) {
        const match = rows.find((r) => r.account_id === params[0] && r.status === 'ACTIVE');
        return (match ? [match] : []) as unknown as R[];
      }
      if (normalized.includes('WHERE account_id = $1')) {
        const match = rows.find((r) => r.account_id === params[0]);
        return (match ? [match] : []) as unknown as R[];
      }
      if (normalized.includes("WHERE status = 'ACTIVE'")) {
        return rows.filter((r) => r.status === 'ACTIVE') as unknown as R[];
      }
      return rows as unknown as R[];
    }

    if (normalized.startsWith('INSERT INTO dream.admin_accounts')) {
      const now = new Date();
      const row: AdminAccountRow = {
        id: String(params[0]),
        account_id: String(params[1]),
        display_name: String(params[2]),
        status: 'ACTIVE',
        is_permanent_primary: Boolean(params[3]),
        note: (params[4] as string | null) ?? null,
        granted_by: (params[5] as string | null) ?? null,
        granted_at: now,
        revoked_by: null,
        revoked_at: null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      if (overlay) {
        overlay.adminAccounts.set(row.id, row);
      } else {
        this.adminAccounts.set(row.id, row);
      }
      return [row] as unknown as R[];
    }

    if (normalized.startsWith('UPDATE dream.admin_accounts SET status = \'ACTIVE\'')) {
      const targetId = String(params[0]);
      const current = this.getEffectiveAdmins(overlay).find(
        (r) => r.id === targetId && r.deleted_at === null && !r.is_permanent_primary
      );
      if (!current) {
        return [];
      }
      const updated: AdminAccountRow = {
        ...current,
        status: 'ACTIVE',
        display_name: String(params[1]),
        granted_by: String(params[2]),
        granted_at: new Date(),
        revoked_by: null,
        revoked_at: null,
        updated_at: new Date(),
      };
      if (overlay) {
        overlay.adminAccounts.set(updated.id, updated);
      } else {
        this.adminAccounts.set(updated.id, updated);
      }
      return [updated] as unknown as R[];
    }

    if (normalized.includes('FROM dream.student_profiles')) {
      const accountId = String(params[0]);
      const rows = this.getEffectiveStudents(overlay).filter(
        (r) => r.account_id === accountId && r.status === 'ACTIVE' && r.deleted_at === null
      );
      if (normalized.includes('COUNT(*)')) {
        return [{ total: rows.length }] as unknown as R[];
      }
      return rows as unknown as R[];
    }

    if (normalized.startsWith('INSERT INTO dream.student_profiles')) {
      const now = new Date();
      const row: SimulatedStudentRow = {
        id: String(params[0]),
        account_id: String(params[1]),
        real_name: String(params[2]),
        english_name: String(params[3]),
        surname_initial: String(params[4]),
        age: Number(params[5]),
        nickname: String(params[6]),
        gender: params[7] as SimulatedStudentRow['gender'],
        birth_date: (params[8] as string | null) ?? null,
        avatar_key: (params[9] as string | null) ?? null,
        preferred_course_type_ids: String(params[10] ?? '[]'),
        status: 'ACTIVE',
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      if (overlay) {
        overlay.studentProfiles.set(row.id, row);
      } else {
        this.studentProfiles.set(row.id, row);
      }
      return [row] as unknown as R[];
    }

    if (normalized.includes('FROM dream.monitor_profiles')) {
      const accountId = String(params[0]);
      const match = Array.from(this.monitorProfiles.values()).find(
        (r) =>
          r.account_id === accountId &&
          (r.status === 'ACTIVE' || r.status === 'HANDOVER_FROZEN') &&
          r.deleted_at === null
      );
      return (match ? [{ '?column?': 1 }] : []) as unknown as R[];
    }

    if (normalized.includes('FROM dream.teacher_profiles')) {
      const accountId = String(params[0]);
      const match = Array.from(this.teacherProfiles.values()).find(
        (r) =>
          r.account_id === accountId &&
          (r.status === 'ACTIVE' || r.status === 'ON_LEAVE' || r.status === 'RESIGNING') &&
          r.deleted_at === null
      );
      return (match ? [{ '?column?': 1 }] : []) as unknown as R[];
    }

    if (normalized.startsWith('INSERT INTO dream.audit_logs')) {
      const row: AuditLogRow = {
        id: String(params[0]),
        actor_account_id: String(params[1]),
        module: String(params[2]),
        action: String(params[3]),
        target_type: String(params[4]),
        target_id: String(params[5]),
        before_state: params[6] ? JSON.parse(String(params[6])) : null,
        after_state: params[7] ? JSON.parse(String(params[7])) : null,
        trace_id: (params[8] as string | null) ?? null,
        created_at: new Date(),
      };
      if (overlay) {
        overlay.auditLogs.push(row);
      } else {
        this.auditLogs.push(row);
      }
      return [row] as unknown as R[];
    }

    throw new Error(`Unsupported simulated SQL: ${normalized}`);
  }

  createDatabaseService(): DatabaseService {
    const clientOverlays = new WeakMap<object, TxOverlay>();

    const db = {
      executeQuery: async <R extends QueryResultRow>(sql: string, params: unknown[] = []) =>
        this.handleQuery<R>(sql, params),
      getOne: async <R extends QueryResultRow>(sql: string, params: unknown[] = []) => {
        const rows = await this.handleQuery<R>(sql, params);
        return rows[0] ?? null;
      },
      executeTx: async <T>(fn: (client: PoolClient) => Promise<T>): Promise<T> => {
        const txId = this.nextTxId++;
        const overlay: TxOverlay = {
          txId,
          heldLockKeys: new Set<string>(),
          authAccounts: new Map<string, AuthAccountSummary>(),
          adminAccounts: new Map<string, AdminAccountRow>(),
          studentProfiles: new Map<string, SimulatedStudentRow>(),
          auditLogs: [],
        };

        const clientObj = {
          query: async <R extends QueryResultRow>(sql: string, params: unknown[] = []) => {
            const rows = await this.handleQuery<R>(sql, params, overlay);
            return { rows };
          },
          release: jest.fn(),
        };
        clientOverlays.set(clientObj, overlay);

        try {
          const result = await fn(clientObj as unknown as PoolClient);
          this.commitOverlay(overlay);
          return result;
        } finally {
          this.releaseAllLocks(txId, overlay);
        }
      },
    };

    return Object.assign(db, {
      getOverlay: (client?: PoolClient) =>
        client ? clientOverlays.get(client as unknown as object) : undefined,
      readEffectiveAuth: (accountId: string, client?: PoolClient) =>
        this.getEffectiveAuth(
          accountId,
          client ? clientOverlays.get(client as unknown as object) : undefined
        ),
      stageAuthDeactivation: (accountId: string, client?: PoolClient) => {
        const overlay = client ? clientOverlays.get(client as unknown as object) : undefined;
        const current = this.getEffectiveAuth(accountId, overlay);
        if (!current) {
          return;
        }
        const next: AuthAccountSummary = {
          ...current,
          accountStatus: 'DEACTIVATED',
          deletedAt: new Date(),
        };
        if (overlay) {
          overlay.authAccounts.set(accountId, next);
        } else {
          this.authAccounts.set(accountId, next);
        }
      },
    }) as unknown as DatabaseService & {
      readEffectiveAuth: (accountId: string, client?: PoolClient) => AuthAccountSummary | undefined;
      stageAuthDeactivation: (accountId: string, client?: PoolClient) => void;
    };
  }
}

describe('Account Deactivation Concurrency Hardening (V1.1.1)', () => {
  const masterAccountId = 'accMaster001';
  const targetAccountId = 'accTarget001';
  const targetEmail = 'target@topee.top';

  function seedBaseWorld(sim: InMemoryPostgresReadCommittedSimulator): void {
    const now = new Date('2026-11-30T10:00:00Z');
    sim.authAccounts.set(masterAccountId, {
      id: masterAccountId,
      email: 'master@topee.top',
      nickname: null,
      emailConfirmedAt: now,
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    });
    sim.authAccounts.set(targetAccountId, {
      id: targetAccountId,
      email: targetEmail,
      nickname: null,
      emailConfirmedAt: now,
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    });
    sim.adminAccounts.set('admMaster001', {
      id: 'admMaster001',
      account_id: masterAccountId,
      display_name: 'Master Admin',
      status: 'ACTIVE',
      is_permanent_primary: true,
      note: null,
      granted_by: null,
      granted_at: now,
      revoked_by: null,
      revoked_at: null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    });
  }

  function createHarness(
    sim: InMemoryPostgresReadCommittedSimulator,
    hooks: {
      onDeactivateInsideTx?: () => Promise<void>;
      onGrantInsideTxAfterReverify?: () => Promise<void>;
    } = {}
  ) {
    const db = sim.createDatabaseService() as DatabaseService & {
      readEffectiveAuth: (accountId: string, client?: PoolClient) => AuthAccountSummary | undefined;
      stageAuthDeactivation: (accountId: string, client?: PoolClient) => void;
    };

    const adminAccountMapper = new AdminAccountMapper(db);
    const monitorProfileMapper = new MonitorProfileMapper(db);
    const teacherProfileMapper = new TeacherProfileMapper(db);
    const studentProfileMapper = new StudentProfileMapper(db);
    const auditLogMapper = new AuditLogMapper(db);

    const identityContextService = new IdentityContextService({
      adminAccountMapper,
      monitorProfileMapper,
      teacherProfileMapper,
      studentProfileMapper,
    });

    const authAccountPort: AuthAccountPort = {
      async findByEmail(email: string): Promise<AuthAccountSummary | null> {
        const normalized = email.trim().toLowerCase();
        for (const account of sim.authAccounts.values()) {
          if (account.email.toLowerCase() === normalized) {
            return { ...account };
          }
        }
        return null;
      },
      async findByIds(
        accountIds: string[],
        client?: PoolClient
      ): Promise<Map<string, AuthAccountSummary>> {
        const result = new Map<string, AuthAccountSummary>();
        for (const id of accountIds) {
          const row = db.readEffectiveAuth(id, client);
          if (row) {
            result.set(id, row);
          }
        }
        if (client && hooks.onGrantInsideTxAfterReverify && accountIds.includes(targetAccountId)) {
          await hooks.onGrantInsideTxAfterReverify();
        }
        return result;
      },
      async deactivateAccountAndRevokeSessions(
        accountId: string,
        client?: PoolClient
      ): Promise<void> {
        if (hooks.onDeactivateInsideTx) {
          await hooks.onDeactivateInsideTx();
        }
        db.stageAuthDeactivation(accountId, client);
      },
    };

    const accountLifecycleService = new AccountLifecycleService({
      db,
      adminAccountMapper,
      monitorProfileMapper,
      teacherProfileMapper,
      studentProfileMapper,
      auditLogMapper,
      identityContextService,
      authAccountPort,
    });

    const adminGovernanceService = new AdminGovernanceService({
      db,
      adminAccountMapper,
      auditLogMapper,
      identityContextService,
      authAccountPort,
    });

    return {
      db,
      studentProfileMapper,
      authAccountPort,
      accountLifecycleService,
      adminGovernanceService,
    };
  }

  function assertLockMutualExclusion(
    sim: InMemoryPostgresReadCommittedSimulator,
    lockKey: string
  ): void {
    const events = sim.lockTimeline.filter((item) => item.key === lockKey);
    let currentHolder: number | null = null;
    for (const ev of events) {
      if (ev.event === 'acquire') {
        expect(currentHolder).toBeNull();
        currentHolder = ev.txId;
      } else if (ev.event === 'release') {
        expect(currentHolder).toBe(ev.txId);
        currentHolder = null;
      }
    }
    expect(currentHolder).toBeNull();
  }

  describe('a) AccountLifecycleService.deactivateSelf || AdminGovernanceService.grantAdmin', () => {
    it('arrival order 1 (deactivate starts first): serializes via lockAccountScope and grantAdmin rejects with 403 ACCOUNT_NOT_ACTIVE', async () => {
      const sim = new InMemoryPostgresReadCommittedSimulator();
      seedBaseWorld(sim);

      const deactivateEnteredCriticalSection = createDeferred();
      const allowDeactivateCommit = createDeferred();

      const { accountLifecycleService, adminGovernanceService } = createHarness(sim, {
        onDeactivateInsideTx: async () => {
          deactivateEnteredCriticalSection.resolve();
          await allowDeactivateCommit.promise;
        },
      });

      const deactivatePromise = accountLifecycleService.deactivateSelf(
        targetAccountId,
        targetEmail,
        { confirmEmail: targetEmail },
        'trace-deact-first'
      );

      // Wait until deactivateSelf holds lockAccountScope(targetAccountId) inside its tx
      await deactivateEnteredCriticalSection.promise;

      // Start grantAdmin concurrently while targetAccount is still committed ACTIVE
      const grantPromise = adminGovernanceService.grantAdmin(
        masterAccountId,
        {
          email: targetEmail,
          displayName: 'Target Ops',
          confirmText: targetEmail,
        },
        'trace-grant-second'
      );

      // Wait until grantAdmin is genuinely blocked on lockAccountScope(targetAccountId)
      await sim.waitForLockContention(targetAccountId);

      // Release deactivateSelf to commit DEACTIVATED
      allowDeactivateCommit.resolve();

      const [deactivateResult, grantResult] = await Promise.allSettled([
        deactivatePromise,
        grantPromise,
      ]);

      expect(deactivateResult.status).toBe('fulfilled');
      expect(grantResult.status).toBe('rejected');
      if (grantResult.status === 'rejected') {
        expect(grantResult.reason).toMatchObject({
          statusCode: 403,
          errorCode: 'ACCOUNT_NOT_ACTIVE',
        });
      }

      assertLockMutualExclusion(sim, targetAccountId);

      const finalAuthStatus = sim.authAccounts.get(targetAccountId)?.accountStatus;
      const activeAdminsForTarget = Array.from(sim.adminAccounts.values()).filter(
        (r) => r.account_id === targetAccountId && r.status === 'ACTIVE' && r.deleted_at === null
      );
      expect(finalAuthStatus).toBe('DEACTIVATED');
      expect(activeAdminsForTarget).toHaveLength(0);
      expect(
        finalAuthStatus === 'DEACTIVATED' && activeAdminsForTarget.length > 0
      ).toBe(false);
    });

    it('arrival order 2 (grantAdmin starts first): serializes via lockAccountScope and deactivateSelf rejects with 409 DEACTIVATE_BLOCKED_ACTIVE_ADMIN', async () => {
      const sim = new InMemoryPostgresReadCommittedSimulator();
      seedBaseWorld(sim);

      const grantEnteredCriticalSection = createDeferred();
      const allowGrantCommit = createDeferred();
      let hookTriggered = false;

      const { accountLifecycleService, adminGovernanceService } = createHarness(sim, {
        onGrantInsideTxAfterReverify: async () => {
          if (!hookTriggered) {
            hookTriggered = true;
            grantEnteredCriticalSection.resolve();
            await allowGrantCommit.promise;
          }
        },
      });

      const grantPromise = adminGovernanceService.grantAdmin(
        masterAccountId,
        {
          email: targetEmail,
          displayName: 'Target Ops',
          confirmText: targetEmail,
        },
        'trace-grant-first'
      );

      // Wait until grantAdmin holds both lockGovernanceScope and lockAccountScope(targetAccountId)
      await grantEnteredCriticalSection.promise;

      const deactivatePromise = accountLifecycleService.deactivateSelf(
        targetAccountId,
        targetEmail,
        { confirmEmail: targetEmail },
        'trace-deact-second'
      );

      // Wait until deactivateSelf is queued waiting on lockAccountScope(targetAccountId)
      await sim.waitForLockContention(targetAccountId);

      allowGrantCommit.resolve();

      const [grantResult, deactivateResult] = await Promise.allSettled([
        grantPromise,
        deactivatePromise,
      ]);

      expect(grantResult.status).toBe('fulfilled');
      expect(deactivateResult.status).toBe('rejected');
      if (deactivateResult.status === 'rejected') {
        expect(deactivateResult.reason).toMatchObject({
          statusCode: 409,
          errorCode: 'DEACTIVATE_BLOCKED_ACTIVE_ADMIN',
        });
      }

      assertLockMutualExclusion(sim, targetAccountId);

      const finalAuthStatus = sim.authAccounts.get(targetAccountId)?.accountStatus;
      const activeAdminsForTarget = Array.from(sim.adminAccounts.values()).filter(
        (r) => r.account_id === targetAccountId && r.status === 'ACTIVE' && r.deleted_at === null
      );
      expect(finalAuthStatus).toBe('ACTIVE');
      expect(activeAdminsForTarget).toHaveLength(1);
      expect(
        finalAuthStatus === 'DEACTIVATED' && activeAdminsForTarget.length > 0
      ).toBe(false);
    });
  });

  describe('b) AccountLifecycleService.deactivateSelf || StudentProfileMapper.lockAccountScope + create', () => {
    async function runM1aCreateStudentTx(
      deps: {
        db: DatabaseService;
        studentProfileMapper: StudentProfileMapper;
        authAccountPort: AuthAccountPort;
      },
      accountId: string,
      nickname: string,
      onAfterLockAndVerify?: () => Promise<void>
    ) {
      return deps.db.executeTx(async (client) => {
        await deps.studentProfileMapper.lockAccountScope(accountId, client);

        const authMap = await deps.authAccountPort.findByIds([accountId], client);
        const liveAccount = authMap.get(accountId);
        if (!liveAccount || liveAccount.accountStatus !== 'ACTIVE') {
          throw new ApiError('Target account is not active', 403, 'ACCOUNT_NOT_ACTIVE');
        }

        if (onAfterLockAndVerify) {
          await onAfterLockAndVerify();
        }

        return deps.studentProfileMapper.create(
          {
            accountId,
            realName: 'Alice Zhang',
            englishName: 'Alice',
            surnameInitial: 'Z',
            age: 8,
            nickname,
          },
          client
        );
      });
    }

    it('arrival order 1 (deactivate starts first): serializes via lockAccountScope and M1A student creation rejects with 403 ACCOUNT_NOT_ACTIVE', async () => {
      const sim = new InMemoryPostgresReadCommittedSimulator();
      seedBaseWorld(sim);

      const deactivateEnteredCriticalSection = createDeferred();
      const allowDeactivateCommit = createDeferred();

      const {
        db,
        studentProfileMapper,
        authAccountPort,
        accountLifecycleService,
      } = createHarness(sim, {
        onDeactivateInsideTx: async () => {
          deactivateEnteredCriticalSection.resolve();
          await allowDeactivateCommit.promise;
        },
      });

      const deactivatePromise = accountLifecycleService.deactivateSelf(
        targetAccountId,
        targetEmail,
        { confirmEmail: targetEmail },
        'trace-deact-student-1'
      );

      await deactivateEnteredCriticalSection.promise;

      const createStudentPromise = runM1aCreateStudentTx(
        { db, studentProfileMapper, authAccountPort },
        targetAccountId,
        'AliceZ08'
      );

      await sim.waitForLockContention(targetAccountId);
      allowDeactivateCommit.resolve();

      const [deactivateResult, studentResult] = await Promise.allSettled([
        deactivatePromise,
        createStudentPromise,
      ]);

      expect(deactivateResult.status).toBe('fulfilled');
      expect(studentResult.status).toBe('rejected');
      if (studentResult.status === 'rejected') {
        expect(studentResult.reason).toMatchObject({
          statusCode: 403,
          errorCode: 'ACCOUNT_NOT_ACTIVE',
        });
      }

      assertLockMutualExclusion(sim, targetAccountId);

      const finalAuthStatus = sim.authAccounts.get(targetAccountId)?.accountStatus;
      const activeStudentCount = await studentProfileMapper.countOfficialActiveByAccountId(
        targetAccountId
      );
      expect(finalAuthStatus).toBe('DEACTIVATED');
      expect(activeStudentCount).toBe(0);
      expect(finalAuthStatus === 'DEACTIVATED' && activeStudentCount > 0).toBe(false);
    });

    it('arrival order 2 (M1A student creation starts first): serializes via lockAccountScope and deactivateSelf rejects with 409 DEACTIVATE_BLOCKED_ACTIVE_STUDENTS', async () => {
      const sim = new InMemoryPostgresReadCommittedSimulator();
      seedBaseWorld(sim);

      const studentTxEnteredCriticalSection = createDeferred();
      const allowStudentTxCommit = createDeferred();

      const {
        db,
        studentProfileMapper,
        authAccountPort,
        accountLifecycleService,
      } = createHarness(sim);

      const createStudentPromise = runM1aCreateStudentTx(
        { db, studentProfileMapper, authAccountPort },
        targetAccountId,
        'AliceZ08',
        async () => {
          studentTxEnteredCriticalSection.resolve();
          await allowStudentTxCommit.promise;
        }
      );

      await studentTxEnteredCriticalSection.promise;

      const deactivatePromise = accountLifecycleService.deactivateSelf(
        targetAccountId,
        targetEmail,
        { confirmEmail: targetEmail },
        'trace-deact-student-2'
      );

      await sim.waitForLockContention(targetAccountId);
      allowStudentTxCommit.resolve();

      const [studentResult, deactivateResult] = await Promise.allSettled([
        createStudentPromise,
        deactivatePromise,
      ]);

      expect(studentResult.status).toBe('fulfilled');
      expect(deactivateResult.status).toBe('rejected');
      if (deactivateResult.status === 'rejected') {
        expect(deactivateResult.reason).toMatchObject({
          statusCode: 409,
          errorCode: 'DEACTIVATE_BLOCKED_ACTIVE_STUDENTS',
        });
      }

      assertLockMutualExclusion(sim, targetAccountId);

      const finalAuthStatus = sim.authAccounts.get(targetAccountId)?.accountStatus;
      const activeStudentCount = await studentProfileMapper.countOfficialActiveByAccountId(
        targetAccountId
      );
      expect(finalAuthStatus).toBe('ACTIVE');
      expect(activeStudentCount).toBe(1);
      expect(finalAuthStatus === 'DEACTIVATED' && activeStudentCount > 0).toBe(false);
    });
  });

  describe('c) AccountLifecycleService.deactivateSelf || AccountLifecycleService.deactivateSelf (concurrent double-deactivation)', () => {
    it('serializes via lockAccountScope so only one succeeds, the second fails with 403 ACCOUNT_NOT_ACTIVE, and only one audit log is appended', async () => {
      const sim = new InMemoryPostgresReadCommittedSimulator();
      seedBaseWorld(sim);

      const firstEnteredCriticalSection = createDeferred();
      const allowFirstCommit = createDeferred();
      let hookTriggered = false;

      const { accountLifecycleService } = createHarness(sim, {
        onDeactivateInsideTx: async () => {
          if (!hookTriggered) {
            hookTriggered = true;
            firstEnteredCriticalSection.resolve();
            await allowFirstCommit.promise;
          }
        },
      });

      const firstDeactivate = accountLifecycleService.deactivateSelf(
        targetAccountId,
        targetEmail,
        { confirmEmail: targetEmail },
        'trace-double-1'
      );

      await firstEnteredCriticalSection.promise;

      const secondDeactivate = accountLifecycleService.deactivateSelf(
        targetAccountId,
        targetEmail,
        { confirmEmail: targetEmail },
        'trace-double-2'
      );

      await sim.waitForLockContention(targetAccountId);
      allowFirstCommit.resolve();

      const [firstResult, secondResult] = await Promise.allSettled([
        firstDeactivate,
        secondDeactivate,
      ]);

      expect(firstResult.status).toBe('fulfilled');
      expect(secondResult.status).toBe('rejected');
      if (secondResult.status === 'rejected') {
        expect(secondResult.reason).toMatchObject({
          statusCode: 403,
          errorCode: 'ACCOUNT_NOT_ACTIVE',
        });
      }

      assertLockMutualExclusion(sim, targetAccountId);

      expect(sim.authAccounts.get(targetAccountId)?.accountStatus).toBe('DEACTIVATED');
      expect(sim.auditLogs).toHaveLength(1);
      expect(sim.auditLogs[0]).toMatchObject({
        action: 'ACCOUNT_DEACTIVATED',
        target_id: targetAccountId,
        trace_id: 'trace-double-1',
      });
    });
  });
});
