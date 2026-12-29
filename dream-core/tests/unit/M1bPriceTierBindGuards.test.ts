/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  AuthAccountPort,
  AuthAccountSummary,
  PriceTierMapper,
  PriceTierRecord,
  PriceTierService,
  PriceTierUsageCheckPort,
  StaffRoleInvalidationPort,
  StaffStatusLogMapper,
  TeacherProfileMapper,
  TeacherProfileRecord,
  TeacherService,
  TeacherServiceDeps,
} from '../../src/index.js';

function createMockClient(): PoolClient {
  return {
    query: jest.fn(),
    release: jest.fn(),
  } as unknown as PoolClient;
}

function createMockDb(client: PoolClient): jest.Mocked<DatabaseService> {
  return {
    executeQuery: jest.fn(),
    getOne: jest.fn(),
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
  } as unknown as jest.Mocked<DatabaseService>;
}

async function expectApiError(
  promise: Promise<unknown>,
  expectedStatus: number,
  expectedErrorCode: string
): Promise<ApiError> {
  try {
    await promise;
    throw new Error(
      `Expected ApiError(${expectedStatus}, ${expectedErrorCode}), but promise resolved`
    );
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    const apiErr = err as ApiError;
    expect(apiErr.statusCode).toBe(expectedStatus);
    expect(apiErr.errorCode).toBe(expectedErrorCode);
    return apiErr;
  }
}

function buildPriceTierRecord(overrides: Partial<PriceTierRecord> = {}): PriceTierRecord {
  return {
    id: 'prt000000001',
    points: 18,
    icon: '🍭',
    labelZh: '18 Points',
    labelEn: '18 Points',
    status: 'ACTIVE',
    createdBy: 'adm000000001',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function buildTeacherRecord(overrides: Partial<TeacherProfileRecord> = {}): TeacherProfileRecord {
  return {
    id: 'tp0000000001',
    accountId: null,
    status: 'PENDING_BIND',
    displayName: 'Emma Johnson',
    monitorProfileId: 'mp0000000001',
    nationalityTimezone: 'America/New_York',
    currentPriceTierId: 'prt000000001',
    introZh: 'Experienced teacher',
    introEn: 'Experienced teacher',
    photoKey: null,
    avatarCropKey: null,
    avatarCropSourceKey: null,
    galleryPhotos: [],
    videoKey: null,
    classinQrKey: null,
    resignationDate: null,
    resignationSetBy: null,
    resignationSetAt: null,
    resignedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function buildAccount(overrides: Partial<AuthAccountSummary> = {}): AuthAccountSummary {
  return {
    id: 'accTeacher02',
    email: 'teacher@example.com',
    nickname: 'Teacher',
    emailConfirmedAt: new Date('2026-01-01T00:00:00Z'),
    bannedUntil: null,
    lockedUntil: null,
    deletedAt: null,
    accountStatus: 'ACTIVE',
    ...overrides,
  };
}

describe('M1B price tier disable guard & teacher account binding', () => {
  let mockClient: PoolClient;
  let mockDb: jest.Mocked<DatabaseService>;
  const nowMs = Date.UTC(2026, 11, 14, 4, 0, 0);

  beforeEach(() => {
    mockClient = createMockClient();
    mockDb = createMockDb(mockClient);
  });

  // =========================================================================
  // PriceTierService.toggleStatus (AC-6-A)
  // =========================================================================
  describe('PriceTierService.toggleStatus', () => {
    let priceTierMapper: jest.Mocked<PriceTierMapper>;
    let auditLogMapper: jest.Mocked<AuditLogMapper>;
    let usagePort: PriceTierUsageCheckPort;

    beforeEach(() => {
      priceTierMapper = {
        findById: jest.fn(),
        countActive: jest.fn(),
        updateStatus: jest.fn(),
      } as unknown as jest.Mocked<PriceTierMapper>;
      auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;
      usagePort = {
        isReady: jest.fn().mockReturnValue(true),
        isPriceTierUsed: jest.fn().mockResolvedValue(false),
      };
    });

    function buildService(): PriceTierService {
      return new PriceTierService({
        db: mockDb,
        priceTierMapper,
        auditLogMapper,
        priceTierUsageCheckPort: usagePort,
      });
    }

    it('disables an unused tier when the guard is ready', async () => {
      const existing = buildPriceTierRecord();
      priceTierMapper.findById.mockResolvedValue(existing);
      priceTierMapper.countActive.mockResolvedValue(3);
      priceTierMapper.updateStatus.mockResolvedValue(
        buildPriceTierRecord({ status: 'DISABLED' })
      );

      const result = await buildService().toggleStatus('adm01', existing.id, {
        status: 'DISABLED',
      });

      expect(result.status).toBe('DISABLED');
      expect(usagePort.isReady).toHaveBeenCalledTimes(1);
      expect(usagePort.isPriceTierUsed).toHaveBeenCalledWith(existing.id, mockClient);
      expect(priceTierMapper.updateStatus).toHaveBeenCalledWith(
        existing.id,
        'DISABLED',
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledTimes(1);
    });

    it('rejects disabling an in-use tier with 409 PRICE_TIER_IN_USE', async () => {
      const existing = buildPriceTierRecord();
      priceTierMapper.findById.mockResolvedValue(existing);
      priceTierMapper.countActive.mockResolvedValue(3);
      (usagePort.isPriceTierUsed as jest.Mock).mockResolvedValue(true);

      await expectApiError(
        buildService().toggleStatus('adm01', existing.id, { status: 'DISABLED' }),
        409,
        'PRICE_TIER_IN_USE'
      );
      expect(priceTierMapper.updateStatus).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('protects the last active tier before invoking the usage guard', async () => {
      const existing = buildPriceTierRecord();
      priceTierMapper.findById.mockResolvedValue(existing);
      priceTierMapper.countActive.mockResolvedValue(1);

      await expectApiError(
        buildService().toggleStatus('adm01', existing.id, { status: 'DISABLED' }),
        409,
        'LAST_ACTIVE_PRICE_TIER_REQUIRED'
      );
      expect(usagePort.isReady).not.toHaveBeenCalled();
      expect(usagePort.isPriceTierUsed).not.toHaveBeenCalled();
      expect(priceTierMapper.updateStatus).not.toHaveBeenCalled();
    });

    it('fails closed with 503 GUARD_NOT_READY when the usage guard is not ready', async () => {
      const existing = buildPriceTierRecord();
      priceTierMapper.findById.mockResolvedValue(existing);
      priceTierMapper.countActive.mockResolvedValue(3);
      (usagePort.isReady as jest.Mock).mockReturnValue(false);

      await expectApiError(
        buildService().toggleStatus('adm01', existing.id, { status: 'DISABLED' }),
        503,
        'GUARD_NOT_READY'
      );
      expect(usagePort.isPriceTierUsed).not.toHaveBeenCalled();
      expect(priceTierMapper.updateStatus).not.toHaveBeenCalled();
    });

    it('keeps repeated disable idempotent without running the usage guard', async () => {
      const existing = buildPriceTierRecord({ status: 'DISABLED' });
      priceTierMapper.findById.mockResolvedValue(existing);

      const result = await buildService().toggleStatus('adm01', existing.id, {
        status: 'DISABLED',
      });

      expect(result).toEqual(existing);
      expect(usagePort.isReady).not.toHaveBeenCalled();
      expect(usagePort.isPriceTierUsed).not.toHaveBeenCalled();
      expect(priceTierMapper.updateStatus).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('listAll, listActive, and createTier enforce uniqueness and log audit', async () => {
      const existing = buildPriceTierRecord({ points: 25, icon: '🍬' });
      priceTierMapper.listAll = jest.fn().mockResolvedValue([existing]);
      priceTierMapper.listActive = jest.fn().mockResolvedValue([existing]);
      priceTierMapper.existsByIcon = jest.fn().mockResolvedValue(false);
      priceTierMapper.create = jest.fn().mockResolvedValue(
        buildPriceTierRecord({ id: 'pt_new_30', points: 30, icon: '🍮', labelZh: '30点', labelEn: '30 pts' })
      );

      const svc = buildService();
      await expect(svc.listAll()).resolves.toEqual([existing]);
      await expect(svc.listActive()).resolves.toEqual([existing]);

      await expectApiError(
        svc.createTier('adm01', { points: -1, icon: '🍮', labelZh: '', labelEn: '' }),
        400,
        'VALIDATION_FAILED'
      );

      await expectApiError(
        svc.createTier('adm01', { points: 25, icon: '🍮', labelZh: '25点', labelEn: '25 pts' }),
        409,
        'PRICE_TIER_POINTS_EXISTS'
      );

      (priceTierMapper.create as jest.Mock).mockRejectedValueOnce(
        Object.assign(new Error('duplicate key'), { code: '23505', constraint: 'uq_price_tiers_points_active' })
      );
      await expectApiError(
        svc.createTier('adm01', { points: 30, icon: '🍮', labelZh: '30点', labelEn: '30 pts' }),
        409,
        'PRICE_TIER_POINTS_EXISTS'
      );

      (priceTierMapper.create as jest.Mock).mockRejectedValueOnce(
        Object.assign(new Error('duplicate key'), { code: '23505', constraint: 'uq_price_tiers_icon_active' })
      );
      await expectApiError(
        svc.createTier('adm01', { points: 30, icon: '🍮', labelZh: '30点', labelEn: '30 pts' }),
        409,
        'PRICE_TIER_ICON_EXISTS'
      );

      const created = await svc.createTier(
        'adm01',
        { points: 30, icon: '🍮', labelZh: '30点', labelEn: '30 pts' },
        'trc_pt_new'
      );
      expect(created.points).toBe(30);
      expect(created.icon).toBe('🍮');
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PRICE_TIER_CREATED',
          targetId: 'pt_new_30',
          afterState: expect.objectContaining({ icon: '🍮' }),
        }),
        mockClient
      );
    });

    it('rejects invalid price tier icons (empty, plain text, multi-emoji, keycap digits)', async () => {
      priceTierMapper.listAll = jest.fn().mockResolvedValue([]);
      priceTierMapper.existsByIcon = jest.fn().mockResolvedValue(false);
      priceTierMapper.create = jest.fn();
      const svc = buildService();

      for (const badIcon of ['', '   ', 'abc', '🍬🍭', '1️⃣', '9', '#️⃣']) {
        await expectApiError(
          svc.createTier('adm01', { points: 35, icon: badIcon, labelZh: '35', labelEn: '35' }),
          400,
          'INVALID_PRICE_TIER_ICON'
        );
      }
      expect(priceTierMapper.create).not.toHaveBeenCalled();
    });

    it('rejects duplicate icon including U+FE0F variant and disabled tiers, and allows reuse after soft delete', async () => {
      let rows: PriceTierRecord[] = [
        buildPriceTierRecord({ id: 'prtHeart', points: 25, icon: '❤️', status: 'DISABLED' }),
      ];
      priceTierMapper.listAll = jest.fn().mockImplementation(async () => rows);
      priceTierMapper.findById = jest.fn().mockImplementation(async (id: string) => rows.find((r) => r.id === id) ?? null);
      priceTierMapper.existsByIcon = jest.fn().mockResolvedValue(false);
      priceTierMapper.softDelete = jest.fn().mockImplementation(async (id: string) => {
        rows = rows.filter((r) => r.id !== id);
        return true;
      });
      priceTierMapper.create = jest.fn().mockResolvedValue(
        buildPriceTierRecord({ id: 'prtNewH', points: 30, icon: '❤', labelZh: '30', labelEn: '30' })
      );

      const svc = buildService();
      await expectApiError(
        svc.createTier('adm01', { points: 30, icon: '❤', labelZh: '30', labelEn: '30' }),
        409,
        'PRICE_TIER_ICON_EXISTS'
      );

      await svc.softDeleteUnusedTier('adm01', 'prtHeart');
      const created = await svc.createTier('adm01', {
        points: 30,
        icon: '❤',
        labelZh: '30',
        labelEn: '30',
      });
      expect(created.id).toBe('prtNewH');
    });

    it('caches listCatalog by minute bucket with single-flight, invalidates on write, and bypasses cache in listAll', async () => {
      let currentNow = 60_000 * 100;
      const tierA = buildPriceTierRecord({ id: 'prtA', points: 16, icon: '🍬' });
      const tierB = buildPriceTierRecord({ id: 'prtB', points: 18, icon: '🍭' });
      let resolvePending: ((v: PriceTierRecord[]) => void) | null = null;
      priceTierMapper.listAll = jest
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<PriceTierRecord[]>((resolve) => {
              resolvePending = resolve;
            })
        )
        .mockResolvedValue([tierA, tierB]);
      priceTierMapper.existsByIcon = jest.fn().mockResolvedValue(false);
      priceTierMapper.create = jest.fn().mockResolvedValue(tierB);

      const svc = new PriceTierService({
        db: mockDb,
        priceTierMapper,
        auditLogMapper,
        priceTierUsageCheckPort: usagePort,
        now: () => currentNow,
      });

      // Single-flight deduplication within the same minute bucket
      const p1 = svc.listCatalog();
      const p2 = svc.listCatalog();
      expect(priceTierMapper.listAll).toHaveBeenCalledTimes(1);
      resolvePending!([tierA]);
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toEqual([tierA]);
      expect(r2).toEqual([tierA]);

      // Subsequent read in same minute hits cache
      await expect(svc.listCatalog()).resolves.toEqual([tierA]);
      expect(priceTierMapper.listAll).toHaveBeenCalledTimes(1);

      // listAll ALWAYS bypasses cache
      await expect(svc.listAll()).resolves.toEqual([tierA, tierB]);
      expect(priceTierMapper.listAll).toHaveBeenCalledTimes(2);

      // Next minute bucket refreshes catalog
      currentNow += 60_000;
      await expect(svc.listCatalog()).resolves.toEqual([tierA, tierB]);
      expect(priceTierMapper.listAll).toHaveBeenCalledTimes(3);

      // Write invalidates cache immediately within the same minute
      priceTierMapper.listAll.mockResolvedValueOnce([tierA]); // inside createTier tx
      priceTierMapper.listAll.mockResolvedValueOnce([tierA, tierB]); // next listCatalog
      await svc.createTier('adm01', { points: 18, icon: '🍭', labelZh: '18', labelEn: '18' });
      await expect(svc.listCatalog()).resolves.toEqual([tierA, tierB]);
      expect(priceTierMapper.listAll).toHaveBeenCalledTimes(5);
    });
  });

  // =========================================================================
  // TeacherService.bindAccount (AC-6-B)
  // =========================================================================
  describe('TeacherService.bindAccount', () => {
    let teacherProfileMapper: jest.Mocked<TeacherProfileMapper>;
    let staffStatusLogMapper: jest.Mocked<StaffStatusLogMapper>;
    let auditLogMapper: jest.Mocked<AuditLogMapper>;
    let accountLookupPort: jest.Mocked<AuthAccountPort>;
    let staffRoleInvalidationPort: jest.Mocked<StaffRoleInvalidationPort>;

    beforeEach(() => {
      teacherProfileMapper = {
        findByIdForUpdate: jest.fn(),
        findByAccountId: jest.fn(),
        update: jest.fn(),
      } as unknown as jest.Mocked<TeacherProfileMapper>;
      staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;
      auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;
      accountLookupPort = {
        findByEmail: jest.fn(),
        findByIds: jest.fn(),
        deactivateAccountAndRevokeSessions: jest.fn(),
      } as unknown as jest.Mocked<AuthAccountPort>;
      staffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
    });

    function buildService(
      overrides: Partial<TeacherServiceDeps> = {}
    ): TeacherService {
      return new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        staffStatusLogMapper,
        auditLogMapper,
        accountLookupPort,
        staffRoleInvalidationPort,
        now: () => nowMs,
        ...overrides,
      });
    }

    function mockAccountById(account: AuthAccountSummary | null): void {
      accountLookupPort.findByIds.mockResolvedValue(
        account ? new Map([[account.id, account]]) : new Map()
      );
    }

    it('binds a PENDING_BIND teacher, transitions to ACTIVE, and invalidates roles', async () => {
      const teacher = buildTeacherRecord();
      const account = buildAccount();
      mockAccountById(account);
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      teacherProfileMapper.findByAccountId.mockResolvedValue(null);
      const updated = buildTeacherRecord({
        accountId: account.id,
        status: 'ACTIVE',
      });
      teacherProfileMapper.update.mockResolvedValue(updated);

      const result = await buildService().bindAccount(
        'adm01',
        teacher.id,
        { accountId: account.id },
        'trace-bind'
      );

      expect(result).toEqual(updated);
      expect(teacherProfileMapper.findByIdForUpdate).toHaveBeenCalledWith(
        teacher.id,
        mockClient
      );
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        teacher.id,
        { accountId: account.id, status: 'ACTIVE' },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER',
          entityId: teacher.id,
          fromStatus: 'PENDING_BIND',
          toStatus: 'ACTIVE',
          triggerSource: 'ADMIN_BIND_ACCOUNT',
          actorAccountId: 'adm01',
          traceId: 'trace-bind',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TEACHER_ACCOUNT_BOUND',
          targetId: teacher.id,
          afterState: { accountId: account.id, status: 'ACTIVE' },
        }),
        mockClient
      );
      expect(staffRoleInvalidationPort.invalidateAccounts).toHaveBeenCalledWith([account.id]);
    });

    it('rebinds an already-bound non-resigned teacher and preserves the status', async () => {
      const teacher = buildTeacherRecord({ accountId: 'accOld000001', status: 'ACTIVE' });
      const account = buildAccount();
      mockAccountById(account);
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      teacherProfileMapper.findByAccountId.mockResolvedValue(null);
      const updated = buildTeacherRecord({ accountId: account.id, status: 'ACTIVE' });
      teacherProfileMapper.update.mockResolvedValue(updated);

      const result = await buildService().bindAccount('adm01', teacher.id, {
        accountId: account.id,
      });

      expect(result.accountId).toBe(account.id);
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        teacher.id,
        { accountId: account.id },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          fromStatus: 'ACTIVE',
          toStatus: 'ACTIVE',
          triggerSource: 'ADMIN_BIND_ACCOUNT',
          metadata: { accountId: account.id, previousAccountId: 'accOld000001' },
        }),
        mockClient
      );
      expect(staffRoleInvalidationPort.invalidateAccounts).toHaveBeenCalledWith([account.id]);
    });

    it('resolves accounts by normalized email and never leaks the email into audit state', async () => {
      const teacher = buildTeacherRecord();
      const account = buildAccount({ email: 'teacher@example.com' });
      accountLookupPort.findByEmail.mockResolvedValue(account);
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      teacherProfileMapper.findByAccountId.mockResolvedValue(null);
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ accountId: account.id, status: 'ACTIVE' })
      );

      await buildService().bindAccount('adm01', teacher.id, {
        email: '  Teacher@Example.COM ',
      });

      expect(accountLookupPort.findByEmail).toHaveBeenCalledWith('teacher@example.com');
      const auditCall = auditLogMapper.append.mock.calls[0][0] as unknown as {
        beforeState: Record<string, unknown>;
        afterState: Record<string, unknown>;
      };
      expect(JSON.stringify(auditCall.beforeState)).not.toContain('teacher@example.com');
      expect(JSON.stringify(auditCall.afterState)).not.toContain('teacher@example.com');
    });

    it('is idempotent when binding the same account to the same teacher', async () => {
      const account = buildAccount();
      const teacher = buildTeacherRecord({ accountId: account.id, status: 'ACTIVE' });
      mockAccountById(account);
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      teacherProfileMapper.findByAccountId.mockResolvedValue(teacher);

      const result = await buildService().bindAccount('adm01', teacher.id, {
        accountId: account.id,
      });

      expect(result).toEqual(teacher);
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(staffRoleInvalidationPort.invalidateAccounts).not.toHaveBeenCalled();
    });

    it('rejects a RESIGNED teacher with 409 TEACHER_NOT_BINDABLE before account lookup', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ accountId: 'accOld000001', status: 'RESIGNED' })
      );

      await expectApiError(
        buildService().bindAccount('adm01', 'tp0000000001', { accountId: 'accTeacher02' }),
        409,
        'TEACHER_NOT_BINDABLE'
      );
      expect(accountLookupPort.findByIds).not.toHaveBeenCalled();
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
    });

    it('returns 404 ACCOUNT_NOT_FOUND when the accountId does not resolve', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      mockAccountById(null);

      await expectApiError(
        buildService().bindAccount('adm01', 'tp0000000001', { accountId: 'accMissing01' }),
        404,
        'ACCOUNT_NOT_FOUND'
      );
    });

    it('returns 404 ACCOUNT_NOT_FOUND when the email does not resolve', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      accountLookupPort.findByEmail.mockResolvedValue(null);

      await expectApiError(
        buildService().bindAccount('adm01', 'tp0000000001', { email: 'ghost@example.com' }),
        404,
        'ACCOUNT_NOT_FOUND'
      );
    });

    it.each([
      ['banned status', { accountStatus: 'BANNED' as const }],
      ['locked status', { accountStatus: 'LOCKED' as const }],
      ['unverified status', { accountStatus: 'UNVERIFIED' as const }],
      ['deleted account', { deletedAt: new Date('2026-12-01T00:00:00Z') }],
      ['active ban window', { bannedUntil: new Date(nowMs + 86_400_000) }],
      ['active lock window', { lockedUntil: new Date(nowMs + 86_400_000) }],
    ])('rejects a non-active account (%s) with 409 ACCOUNT_NOT_ACTIVE', async (_label, overrides) => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      const account = buildAccount(overrides as Partial<AuthAccountSummary>);
      mockAccountById(account);

      await expectApiError(
        buildService().bindAccount('adm01', 'tp0000000001', { accountId: account.id }),
        409,
        'ACCOUNT_NOT_ACTIVE'
      );
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
    });

    it('rejects an account already bound to another teacher with 409 TEACHER_ACCOUNT_ALREADY_BOUND', async () => {
      const account = buildAccount();
      mockAccountById(account);
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ id: 'tp0000000002' })
      );
      teacherProfileMapper.findByAccountId.mockResolvedValue(
        buildTeacherRecord({ id: 'tp0000000003', accountId: account.id, status: 'ACTIVE' })
      );

      await expectApiError(
        buildService().bindAccount('adm01', 'tp0000000002', { accountId: account.id }),
        409,
        'TEACHER_ACCOUNT_ALREADY_BOUND'
      );
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
    });

    it('maps a concurrent unique-index conflict to 409 TEACHER_ACCOUNT_ALREADY_BOUND', async () => {
      const teacher = buildTeacherRecord();
      const account = buildAccount();
      mockAccountById(account);
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      teacherProfileMapper.findByAccountId.mockResolvedValue(null);
      teacherProfileMapper.update.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' })
      );

      await expectApiError(
        buildService().bindAccount('adm01', teacher.id, { accountId: account.id }),
        409,
        'TEACHER_ACCOUNT_ALREADY_BOUND'
      );
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('returns 404 TEACHER_NOT_FOUND when the teacher does not exist', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(null);

      await expectApiError(
        buildService().bindAccount('adm01', 'tpMissing001', { accountId: 'accTeacher02' }),
        404,
        'TEACHER_NOT_FOUND'
      );
    });

    it('rejects payloads that provide both accountId and email', async () => {
      await expectApiError(
        buildService().bindAccount('adm01', 'tp0000000001', {
          accountId: 'accTeacher02',
          email: 'teacher@example.com',
        }),
        400,
        'VALIDATION_FAILED'
      );
      expect(teacherProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
    });

    it('logs a warning and keeps the committed bind when the invalidation port is missing', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      const teacher = buildTeacherRecord();
      const account = buildAccount();
      mockAccountById(account);
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      teacherProfileMapper.findByAccountId.mockResolvedValue(null);
      const updated = buildTeacherRecord({ accountId: account.id, status: 'ACTIVE' });
      teacherProfileMapper.update.mockResolvedValue(updated);

      const result = await buildService({
        staffRoleInvalidationPort: undefined,
      }).bindAccount('adm01', teacher.id, { accountId: account.id });

      expect(result).toEqual(updated);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'STAFF_ROLE_INVALIDATION_PORT_MISSING',
          accountId: account.id,
        })
      );
      warnSpy.mockRestore();
    });
  });

  // =========================================================================
  // TeacherService.updateProfile (Draft price tier correction vs bound lock)
  // =========================================================================
  describe('TeacherService.updateProfile draft price tier correction', () => {
    let teacherProfileMapper: jest.Mocked<TeacherProfileMapper>;
    let priceTierMapper: jest.Mocked<PriceTierMapper>;
    let auditLogMapper: jest.Mocked<AuditLogMapper>;

    beforeEach(() => {
      teacherProfileMapper = {
        findByIdForUpdate: jest.fn(),
        update: jest.fn(),
      } as unknown as jest.Mocked<TeacherProfileMapper>;
      priceTierMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<PriceTierMapper>;
      auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;
    });

    function buildTeacherService(): TeacherService {
      return new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        auditLogMapper,
        now: () => nowMs,
      });
    }

    it('allows changing currentPriceTierId when teacher is PENDING_BIND and accountId is null', async () => {
      const draftTeacher = buildTeacherRecord({
        status: 'PENDING_BIND',
        accountId: null,
        currentPriceTierId: 'prt000000016',
      });
      const prevTier = buildPriceTierRecord({ id: 'prt000000016', points: 16, icon: '🍬' });
      const nextTier = buildPriceTierRecord({ id: 'prt000000021', points: 21, icon: '🍫' });
      const updatedTeacher = { ...draftTeacher, currentPriceTierId: 'prt000000021' };

      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(draftTeacher);
      priceTierMapper.findById.mockImplementation(async (id: string) => {
        if (id === 'prt000000021') return nextTier;
        if (id === 'prt000000016') return prevTier;
        return null;
      });
      teacherProfileMapper.update.mockResolvedValue(updatedTeacher);

      const result = await buildTeacherService().updateProfile('mon01', draftTeacher.id, {
        currentPriceTierId: 'prt000000021',
      });

      expect(result.currentPriceTierId).toBe('prt000000021');
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        draftTeacher.id,
        expect.objectContaining({ currentPriceTierId: 'prt000000021' }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TEACHER_PROFILE_UPDATED',
          beforeState: expect.objectContaining({ currentPriceTierId: 'prt000000016', priceTierIcon: '🍬' }),
          afterState: expect.objectContaining({ currentPriceTierId: 'prt000000021', priceTierIcon: '🍫' }),
        }),
        mockClient
      );
    });

    it('rejects changing currentPriceTierId on bound/active teachers with 403 TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN', async () => {
      const activeTeacher = buildTeacherRecord({
        status: 'ACTIVE',
        accountId: 'accTeacher01',
        currentPriceTierId: 'prt000000016',
      });
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(activeTeacher);

      await expectApiError(
        buildTeacherService().updateProfile('adm01', activeTeacher.id, {
          currentPriceTierId: 'prt000000021',
        }),
        403,
        'TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN'
      );
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
    });
  });
});
