/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  AuthAccountPort,
  AuthAccountSummary,
  ClassMapper,
  FailClosedPriceTierUsageCheckStub,
  FailClosedStaffLifecycleGuardStub,
  M4NotificationPort,
  MonitorHandoverWorkflow,
  MonitorProfileMapper,
  MonitorProfileRecord,
  MonitorService,
  PriceTierMapper,
  PriceTierRecord,
  PriceTierService,
  PriceTierUsageCheckPort,
  SlotsByDaySchema,
  StaffLifecycleGuardPort,
  StaffRoleInvalidationPort,
  StaffStatusLogMapper,
  StudentProfileMapper,
  StudentProfileRecord,
  StudentProfileStatusLogMapper,
  SystemConfigMapper,
  SystemConfigRecord,
  SystemConfigService,
  TeacherPriceScheduleMapper,
  TeacherPriceScheduleRecord,
  TeacherProfileMapper,
  TeacherProfileRecord,
  TeacherProfileWithDetailsRecord,
  TeacherService,
  TeacherSlotOccupancyMapper,
  TeacherWeeklyTemplateMapper,
  TeacherWeeklyTemplateRecord,
  TimeslotMapper,
  TrialStudentService,
  createEmptySlotsByDay,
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
    accountId: 'accTeacher01',
    status: 'ACTIVE',
    displayName: 'Emma Johnson',
    monitorProfileId: 'mp0000000001',
    nationalityTimezone: 'America/New_York',
    currentPriceTierId: 'prt000000001',
    introZh: 'Experienced teacher',
    introEn: 'Experienced teacher',
    photoKey: 'dream/teachers/photos/emma.webp',
    avatarCropKey: 'dream/teachers/photos/emma_crop.webp',
    avatarCropSourceKey: 'dream/teachers/photos/emma_src.webp',
    galleryPhotos: [{ key: 'dream/teachers/photos/emma_1.webp', sortOrder: 1 }],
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

function buildTeacherDetailsRecord(
  overrides: Partial<TeacherProfileWithDetailsRecord> = {}
): TeacherProfileWithDetailsRecord {
  return {
    ...buildTeacherRecord(),
    monitorDisplayName: 'Sarah Monitor',
    priceTierPoints: 18,
    priceTierLabelZh: '18 Points',
    priceTierLabelEn: '18 Points',
    ...overrides,
  };
}

function buildMonitorRecord(overrides: Partial<MonitorProfileRecord> = {}): MonitorProfileRecord {
  return {
    id: 'mp0000000001',
    accountId: 'accMonitor01',
    status: 'ACTIVE',
    displayName: 'Sarah Monitor',
    phone: '+8613800000001',
    wechatQrKey: 'dream/monitors/qr/sarah.png',
    appointedBy: 'adm000000001',
    appointedAt: new Date('2026-12-01T00:00:00Z'),
    handoverFrozenAt: null,
    handoverExpiresAt: null,
    resignedAt: null,
    resignedBy: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

describe('M1B Staff Services & MonitorHandoverWorkflow (Unit Tests)', () => {
  let mockClient: PoolClient;
  let mockDb: jest.Mocked<DatabaseService>;

  beforeEach(() => {
    mockClient = createMockClient();
    mockDb = createMockDb(mockClient);
  });

  // =========================================================================
  // PriceTierService
  // =========================================================================
  describe('PriceTierService', () => {
    let priceTierMapper: jest.Mocked<PriceTierMapper>;
    let auditLogMapper: jest.Mocked<AuditLogMapper>;

    beforeEach(() => {
      priceTierMapper = {
        listAll: jest.fn(),
        listActive: jest.fn(),
        countActive: jest.fn(),
        findById: jest.fn(),
        create: jest.fn(),
        updateStatus: jest.fn(),
        softDelete: jest.fn(),
      } as unknown as jest.Mocked<PriceTierMapper>;
      auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;
    });

    it('rejects duplicate points on createTier with 409 PRICE_TIER_POINTS_EXISTS', async () => {
      priceTierMapper.listAll.mockResolvedValue([buildPriceTierRecord({ points: 20 })]);

      const service = new PriceTierService({
        db: mockDb,
        priceTierMapper,
        auditLogMapper,
      });

      await expectApiError(
        service.createTier('adm01', { points: 20, labelZh: '20', labelEn: '20' }),
        409,
        'PRICE_TIER_POINTS_EXISTS'
      );
      expect(priceTierMapper.create).not.toHaveBeenCalled();
    });

    it('protects the last active tier from being disabled (409 LAST_ACTIVE_PRICE_TIER_REQUIRED)', async () => {
      priceTierMapper.findById.mockResolvedValue(buildPriceTierRecord({ status: 'ACTIVE' }));
      priceTierMapper.countActive.mockResolvedValue(1);

      const service = new PriceTierService({
        db: mockDb,
        priceTierMapper,
        auditLogMapper,
      });

      await expectApiError(
        service.toggleStatus('adm01', 'prt000000001', { status: 'DISABLED' }),
        409,
        'LAST_ACTIVE_PRICE_TIER_REQUIRED'
      );
      expect(priceTierMapper.updateStatus).not.toHaveBeenCalled();
    });

    it('throws 503 GUARD_NOT_READY on softDeleteUnusedTier when default FailClosed stub is active', async () => {
      const service = new PriceTierService({
        db: mockDb,
        priceTierMapper,
        auditLogMapper,
        priceTierUsageCheckPort: new FailClosedPriceTierUsageCheckStub(),
      });

      await expectApiError(
        service.softDeleteUnusedTier('adm01', 'prt000000001'),
        503,
        'GUARD_NOT_READY'
      );
    });

    it('blocks softDeleteUnusedTier with 409 PRICE_TIER_IN_USE when tier is referenced', async () => {
      const usagePort: PriceTierUsageCheckPort = {
        isReady: () => true,
        isPriceTierUsed: jest.fn().mockResolvedValue(true),
      };
      priceTierMapper.findById.mockResolvedValue(buildPriceTierRecord());

      const service = new PriceTierService({
        db: mockDb,
        priceTierMapper,
        auditLogMapper,
        priceTierUsageCheckPort: usagePort,
      });

      await expectApiError(
        service.softDeleteUnusedTier('adm01', 'prt000000001'),
        409,
        'PRICE_TIER_IN_USE'
      );
      expect(priceTierMapper.softDelete).not.toHaveBeenCalled();
    });

    it('soft-deletes unused disabled tier when usage guard is ready and unused', async () => {
      const usagePort: PriceTierUsageCheckPort = {
        isReady: () => true,
        isPriceTierUsed: jest.fn().mockResolvedValue(false),
      };
      priceTierMapper.findById.mockResolvedValue(buildPriceTierRecord({ status: 'DISABLED' }));
      priceTierMapper.softDelete.mockResolvedValue(true);

      const service = new PriceTierService({
        db: mockDb,
        priceTierMapper,
        auditLogMapper,
        priceTierUsageCheckPort: usagePort,
      });

      await service.softDeleteUnusedTier('adm01', 'prt000000001', 'trace-1');
      expect(priceTierMapper.softDelete).toHaveBeenCalledWith('prt000000001', mockClient);
      expect(auditLogMapper.append).toHaveBeenCalledTimes(1);
    });
  });

  // =========================================================================
  // TeacherService
  // =========================================================================
  describe('TeacherService', () => {
    let teacherProfileMapper: jest.Mocked<TeacherProfileMapper>;
    let priceTierMapper: jest.Mocked<PriceTierMapper>;
    let teacherPriceScheduleMapper: jest.Mocked<TeacherPriceScheduleMapper>;
    let teacherWeeklyTemplateMapper: jest.Mocked<TeacherWeeklyTemplateMapper>;
    let staffStatusLogMapper: jest.Mocked<StaffStatusLogMapper>;
    let auditLogMapper: jest.Mocked<AuditLogMapper>;
    let systemConfigMapper: jest.Mocked<SystemConfigMapper>;
    let systemConfigService: SystemConfigService;

    beforeEach(() => {
      teacherProfileMapper = {
        create: jest.fn(),
        findById: jest.fn(),
        findByIdForUpdate: jest.fn(),
        findByAccountId: jest.fn(),
        update: jest.fn(),
        findPublicList: jest.fn(),
        findAllWithDetails: jest.fn(),
        findByMonitorProfileId: jest.fn(),
        findResigningDueByDate: jest.fn(),
      } as unknown as jest.Mocked<TeacherProfileMapper>;

      priceTierMapper = {
        findById: jest.fn(),
        listAll: jest.fn(),
      } as unknown as jest.Mocked<PriceTierMapper>;

      teacherPriceScheduleMapper = {
        findPendingByTeacherId: jest.fn(),
        findAllPending: jest.fn().mockResolvedValue([]),
        createPending: jest.fn(),
        cancelPending: jest.fn(),
        findDuePendingSchedules: jest.fn(),
        markApplied: jest.fn(),
      } as unknown as jest.Mocked<TeacherPriceScheduleMapper>;

      teacherWeeklyTemplateMapper = {
        findByTeacherId: jest.fn(),
        upsertOptimistic: jest.fn(),
      } as unknown as jest.Mocked<TeacherWeeklyTemplateMapper>;

      staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;

      auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;

      const anchorConfigRecord: SystemConfigRecord = {
        id: 'cfg000000001',
        configKey: 'global_4week_anchor_monday',
        valueJson: '2026-11-30',
        description: '4-week anchor',
        isEditable: false,
        isLockedImmutable: true,
        updatedBy: null,
        createdAt: new Date('2026-11-30T00:00:00Z'),
        updatedAt: new Date('2026-11-30T00:00:00Z'),
        deletedAt: null,
      };

      systemConfigMapper = {
        findAllActive: jest.fn().mockResolvedValue([anchorConfigRecord]),
      } as unknown as jest.Mocked<SystemConfigMapper>;

      systemConfigService = new SystemConfigService({
        db: mockDb,
        systemConfigMapper,
        auditLogMapper,
        now: () => Date.UTC(2026, 11, 5, 4, 0, 0),
      });
    });

    it('rejects duplicate accountId on createTeacher with 409 TEACHER_ACCOUNT_ALREADY_EXISTS', async () => {
      teacherProfileMapper.findByAccountId.mockResolvedValue(buildTeacherRecord());

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      await expectApiError(
        service.createTeacher('adm01', {
          accountId: 'accTeacher01',
          displayName: 'Emma',
        }),
        409,
        'TEACHER_ACCOUNT_ALREADY_EXISTS'
      );
      expect(teacherProfileMapper.create).not.toHaveBeenCalled();
    });

    it('updates profile fields and records AuditHelper diff', async () => {
      const existing = buildTeacherRecord();
      const updated = buildTeacherRecord({
        avatarCropKey: 'dream/teachers/photos/new_crop.webp',
        videoKey: 'dream/teachers/videos/intro.mp4',
        nationalityTimezone: 'Europe/London',
      });
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(existing);
      teacherProfileMapper.update.mockResolvedValue(updated);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      const res = await service.updateProfile('adm01', existing.id, {
        avatarCropKey: 'dream/teachers/photos/new_crop.webp',
        introVideoKey: 'dream/teachers/videos/intro.mp4',
        nationalityTimezone: 'Europe/London',
      });

      expect(res.avatarCropKey).toBe('dream/teachers/photos/new_crop.webp');
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TEACHER_PROFILE_UPDATED',
          beforeState: {
            avatarCropKey: 'dream/teachers/photos/emma_crop.webp',
            videoKey: null,
            nationalityTimezone: 'America/New_York',
          },
          afterState: {
            avatarCropKey: 'dream/teachers/photos/new_crop.webp',
            videoKey: 'dream/teachers/videos/intro.mp4',
            nationalityTimezone: 'Europe/London',
          },
        }),
        mockClient
      );
    });

    it('getPublicList filters out RESIGNED and strips PII/internal fields', async () => {
      teacherProfileMapper.findPublicList.mockResolvedValue([
        buildTeacherDetailsRecord({ id: 'tp01', status: 'ACTIVE' }),
        buildTeacherDetailsRecord({ id: 'tp02', status: 'RESIGNED' }),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      const list = await service.getPublicList();
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe('tp01');
      expect((list[0] as unknown as Record<string, unknown>).accountId).toBeUndefined();
      expect((list[0] as unknown as Record<string, unknown>).avatarCropSourceKey).toBeUndefined();
      expect((list[0] as unknown as Record<string, unknown>).resignationSetBy).toBeUndefined();
      expect((list[0] as unknown as Record<string, unknown>).emailMasked).toBeUndefined();
    });

    it('enforces optimistic locking (409 STALE_DATA_CONFLICT) on updateWeeklyTemplate', async () => {
      teacherProfileMapper.findById.mockResolvedValue(buildTeacherRecord());
      teacherWeeklyTemplateMapper.upsertOptimistic.mockResolvedValue(null);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      const slots = createEmptySlotsByDay();
      slots['1'] = ['09:00', '09:30'];

      await expectApiError(
        service.updateWeeklyTemplate('adm01', 'tp0000000001', slots, 1),
        409,
        'STALE_DATA_CONFLICT'
      );
    });

    it('schedules next-cycle price via CycleAnchorCalculator and rejects duplicate PENDING (409)', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ currentPriceTierId: 'prt000000001' })
      );
      priceTierMapper.findById.mockResolvedValue(
        buildPriceTierRecord({ id: 'prt000000002', points: 24 })
      );

      const createdSchedule: TeacherPriceScheduleRecord = {
        id: 'tps000000001',
        teacherProfileId: 'tp0000000001',
        fromPriceTierId: 'prt000000001',
        toPriceTierId: 'prt000000002',
        effectiveDate: '2026-12-28',
        status: 'PENDING',
        createdBy: 'adm01',
        appliedAt: null,
        cancelledAt: null,
        cancelledBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(null);
      teacherPriceScheduleMapper.createPending.mockResolvedValue(createdSchedule);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        now: () => Date.UTC(2026, 11, 5, 4, 0, 0),
      });

      const scheduled = await service.scheduleNextCyclePrice(
        'adm01',
        'tp0000000001',
        'prt000000002'
      );
      expect(scheduled.effectiveDate).toBe('2026-12-28');
      expect(teacherPriceScheduleMapper.createPending).toHaveBeenCalledWith(
        expect.objectContaining({
          effectiveDate: '2026-12-28',
          fromPriceTierId: 'prt000000001',
          toPriceTierId: 'prt000000002',
        }),
        mockClient
      );

      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(createdSchedule);
      await expectApiError(
        service.scheduleNextCyclePrice('adm01', 'tp0000000001', 'prt000000002'),
        409,
        'PENDING_PRICE_SCHEDULE_EXISTS'
      );

      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(createdSchedule);
      await expectApiError(
        service.scheduleNextCyclePrice(
          'adm01',
          'tp0000000001',
          'prt000000002',
          undefined,
          undefined,
          false
        ),
        409,
        'PENDING_PRICE_SCHEDULE_EXISTS'
      );
    });

    it('overwrites existing PENDING price schedule with CANCELLED_MANUAL when confirmOverwrite is true', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ currentPriceTierId: 'prt000000001' })
      );
      priceTierMapper.findById.mockResolvedValue(
        buildPriceTierRecord({ id: 'prt000000003', points: 30 })
      );

      const existingSchedule: TeacherPriceScheduleRecord = {
        id: 'tps000000001',
        teacherProfileId: 'tp0000000001',
        fromPriceTierId: 'prt000000001',
        toPriceTierId: 'prt000000002',
        effectiveDate: '2026-12-28',
        status: 'PENDING',
        createdBy: 'adm01',
        appliedAt: null,
        cancelledAt: null,
        cancelledBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      const replacementSchedule: TeacherPriceScheduleRecord = {
        ...existingSchedule,
        id: 'tps000000002',
        toPriceTierId: 'prt000000003',
      };

      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(existingSchedule);
      teacherPriceScheduleMapper.cancelPending.mockResolvedValueOnce({
        ...existingSchedule,
        status: 'CANCELLED_MANUAL',
      });
      teacherPriceScheduleMapper.createPending.mockResolvedValueOnce(replacementSchedule);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        now: () => Date.UTC(2026, 11, 5, 4, 0, 0),
      });

      const scheduled = await service.scheduleNextCyclePrice(
        'adm01',
        'tp0000000001',
        'prt000000003',
        'Adjust to 30 pts',
        'trace-overwrite',
        true
      );

      expect(scheduled.id).toBe('tps000000002');
      expect(teacherPriceScheduleMapper.cancelPending).toHaveBeenCalledWith(
        'tp0000000001',
        'CANCELLED_MANUAL',
        'adm01',
        mockClient
      );
      expect(teacherPriceScheduleMapper.createPending).toHaveBeenCalledWith(
        expect.objectContaining({
          teacherProfileId: 'tp0000000001',
          fromPriceTierId: 'prt000000001',
          toPriceTierId: 'prt000000003',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TEACHER_PRICE_SCHEDULED',
          targetId: 'tps000000002',
          beforeState: {
            currentPriceTierId: 'prt000000001',
            overwrittenScheduleId: 'tps000000001',
            previousToPriceTierId: 'prt000000002',
          },
          afterState: {
            toPriceTierId: 'prt000000003',
            effectiveDate: '2026-12-28',
            reason: 'Adjust to 30 pts',
          },
        }),
        mockClient
      );
    });

    it('enforces 0-6 galleryPhotos limit on createTeacher and updateProfile', async () => {
      const sixPhotos = Array.from({ length: 6 }, (_, index) => ({
        key: `dream/teachers/photos/g${index + 1}.webp`,
        sortOrder: index,
      }));
      const sevenPhotos = Array.from({ length: 7 }, (_, index) => ({
        key: `dream/teachers/photos/g${index + 1}.webp`,
        sortOrder: index,
      }));

      teacherProfileMapper.create.mockResolvedValue(
        buildTeacherRecord({ id: 'tpNew0000001', galleryPhotos: sixPhotos })
      );
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ galleryPhotos: [] })
      );

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      const createdSix = await service.createTeacher('adm01', {
        displayName: 'Gallery Six',
        galleryPhotos: sixPhotos,
      });
      expect(createdSix.galleryPhotos).toHaveLength(6);

      const updatedZero = await service.updateProfile('adm01', 'tp0000000001', {
        galleryPhotos: [],
      });
      expect(updatedZero.galleryPhotos).toHaveLength(0);

      await expectApiError(
        service.createTeacher('adm01', {
          displayName: 'Gallery Seven',
          galleryPhotos: sevenPhotos,
        }),
        400,
        'VALIDATION_FAILED'
      );

      await expectApiError(
        service.updateProfile('adm01', 'tp0000000001', {
          galleryPhotos: sevenPhotos,
        }),
        400,
        'VALIDATION_FAILED'
      );
    });

    it('updateImmediatePrice cancels any PENDING schedule as CANCELLED_BY_IMMEDIATE', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      priceTierMapper.findById.mockResolvedValue(
        buildPriceTierRecord({ id: 'prt000000002', points: 24 })
      );
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ currentPriceTierId: 'prt000000002' })
      );

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      const updated = await service.updateImmediatePrice('adm01', 'tp0000000001', 'prt000000002');
      expect(updated.currentPriceTierId).toBe('prt000000002');
      expect(teacherPriceScheduleMapper.cancelPending).toHaveBeenCalledWith(
        'tp0000000001',
        'CANCELLED_BY_IMMEDIATE',
        'adm01',
        mockClient
      );
    });

    it('scheduleResignation throws 503 GUARD_NOT_READY when FailClosed stub is active', async () => {
      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        staffLifecycleGuardPort: new FailClosedStaffLifecycleGuardStub(),
      });

      await expectApiError(
        service.scheduleResignation('adm01', 'tp0000000001', { resignationDate: '2026-12-31' }),
        503,
        'GUARD_NOT_READY'
      );
    });

    it('scheduleResignation sets RESIGNING, cancels pending price schedule, and logs staff status', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNING', resignationDate: '2026-12-31' })
      );

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        staffLifecycleGuardPort: guardPort,
      });

      const res = await service.scheduleResignation('adm01', 'tp0000000001', {
        resignationDate: '2026-12-31',
        reason: 'Relocating',
      });
      expect(res.status).toBe('RESIGNING');
      expect(teacherPriceScheduleMapper.cancelPending).toHaveBeenCalledWith(
        'tp0000000001',
        'CANCELLED_BY_RESIGN',
        'adm01',
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER',
          entityId: 'tp0000000001',
          fromStatus: 'ACTIVE',
          toStatus: 'RESIGNING',
        }),
        mockClient
      );
    });

    it('runDailyResignationAndPriceBatch applies due schedules and transitions due resignations when guard ready', async () => {
      const dueSchedule: TeacherPriceScheduleRecord = {
        id: 'tps000000001',
        teacherProfileId: 'tp0000000001',
        fromPriceTierId: 'prt000000001',
        toPriceTierId: 'prt000000002',
        effectiveDate: '2026-12-28',
        status: 'PENDING',
        createdBy: 'adm01',
        appliedAt: null,
        cancelledAt: null,
        cancelledBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      teacherPriceScheduleMapper.findDuePendingSchedules.mockResolvedValue([dueSchedule]);
      teacherPriceScheduleMapper.markApplied.mockResolvedValue({
        ...dueSchedule,
        status: 'APPLIED',
      });

      const resigningTeacher = buildTeacherRecord({
        id: 'tp0000000002',
        accountId: 'accTeacher02',
        status: 'RESIGNING',
        resignationDate: '2026-12-28',
      });
      teacherProfileMapper.findResigningDueByDate.mockResolvedValue([resigningTeacher]);
      teacherProfileMapper.findByIdForUpdate
        .mockResolvedValueOnce(buildTeacherRecord({ id: 'tp0000000001' }))
        .mockResolvedValueOnce(resigningTeacher);
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ id: 'tp0000000002', status: 'RESIGNED' })
      );

      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
      };
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        staffLifecycleGuardPort: guardPort,
        staffRoleInvalidationPort: invalidationPort,
      });

      const batchResult = await service.runDailyResignationAndPriceBatch('2026-12-28');
      expect(batchResult.appliedSchedulesCount).toBe(1);
      expect(batchResult.resignedTeachersCount).toBe(1);
      expect(batchResult.skippedResignationsDueToGuard).toBe(false);
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accTeacher02']);
    });

    it('implements TeacherPricingQueryPort and TeacherAvailabilityQueryPort', async () => {
      teacherProfileMapper.findById.mockResolvedValue(
        buildTeacherRecord({ currentPriceTierId: 'prt000000001' })
      );
      priceTierMapper.findById.mockResolvedValue(buildPriceTierRecord({ points: 18 }));
      priceTierMapper.listAll.mockResolvedValue([buildPriceTierRecord({ points: 18 })]);
      const templateRecord: TeacherWeeklyTemplateRecord = {
        id: 'twt000000001',
        teacherProfileId: 'tp0000000001',
        slotsByDay: { ...createEmptySlotsByDay(), '1': ['19:00'] },
        version: 2,
        updatedBy: 'adm01',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      teacherWeeklyTemplateMapper.findByTeacherId.mockResolvedValue(templateRecord);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      expect(await service.getCurrentPricePoints('tp0000000001')).toBe(18);
      const batch = await service.getBatchPricePoints(['tp0000000001']);
      expect(batch.get('tp0000000001')).toBe(18);
      const weekly = await service.getWeeklyTemplate('tp0000000001');
      expect(weekly['1']).toEqual(['19:00']);
    });

    // -----------------------------------------------------------------------
    // V1.2 staff list emailMasked aggregation
    // -----------------------------------------------------------------------
    function buildAuthSummary(
      id: string,
      email: string,
      overrides: Partial<AuthAccountSummary> = {}
    ): AuthAccountSummary {
      return {
        id,
        email,
        nickname: null,
        emailConfirmedAt: new Date('2026-11-01T00:00:00Z'),
        bannedUntil: null,
        lockedUntil: null,
        deletedAt: null,
        accountStatus: 'ACTIVE',
        ...overrides,
      };
    }

    function buildAccountLookupPort(
      accounts: AuthAccountSummary[]
    ): jest.Mocked<AuthAccountPort> {
      const byId = new Map(accounts.map((account) => [account.id, account]));
      return {
        findByEmail: jest.fn(),
        findByIds: jest.fn().mockResolvedValue(byId),
        deactivateAccountAndRevokeSessions: jest.fn(),
      };
    }

    it('listAdminTeachers attaches masked emails via a single batch findByIds call', async () => {
      teacherProfileMapper.findAllWithDetails.mockResolvedValue([
        buildTeacherDetailsRecord({ id: 'tpA', accountId: 'accA' }),
        buildTeacherDetailsRecord({ id: 'tpB', accountId: 'accB' }),
        buildTeacherDetailsRecord({ id: 'tpC', accountId: null }),
      ]);
      const accountLookupPort = buildAccountLookupPort([
        buildAuthSummary('accA', 'alice@example.com'),
        buildAuthSummary('accB', 'bob@example.com'),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        accountLookupPort,
      });

      const list = await service.listAdminTeachers();

      expect(list.map((item) => item.emailMasked)).toEqual([
        'al***@example.com',
        'bo***@example.com',
        null,
      ]);
      expect(accountLookupPort.findByIds).toHaveBeenCalledTimes(1);
      expect(accountLookupPort.findByIds).toHaveBeenCalledWith(['accA', 'accB']);
    });

    it('listAdminTeachers degrades every emailMasked to null when the batch lookup fails', async () => {
      teacherProfileMapper.findAllWithDetails.mockResolvedValue([
        buildTeacherDetailsRecord({ id: 'tpA', accountId: 'accA' }),
      ]);
      const accountLookupPort = buildAccountLookupPort([]);
      accountLookupPort.findByIds.mockRejectedValueOnce(new Error('auth-core unavailable'));

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        accountLookupPort,
      });

      const list = await service.listAdminTeachers();

      expect(list).toHaveLength(1);
      expect(list[0].emailMasked).toBeNull();
    });

    it('listAdminTeachers degrades to null when the account lookup port is absent', async () => {
      teacherProfileMapper.findAllWithDetails.mockResolvedValue([
        buildTeacherDetailsRecord({ id: 'tpA', accountId: 'accA' }),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
      });

      const list = await service.listAdminTeachers();

      expect(list[0].emailMasked).toBeNull();
    });

    it('listMonitorTeachers uses the targeted monitor query and attaches masked emails', async () => {
      teacherProfileMapper.findByMonitorProfileId.mockResolvedValue([
        buildTeacherRecord({
          id: 'tpC',
          accountId: 'accC',
          monitorProfileId: 'mp0000000001',
          createdAt: new Date('2026-12-01T00:00:00Z'),
        }),
        buildTeacherRecord({
          id: 'tpA',
          accountId: 'accA',
          monitorProfileId: 'mp0000000001',
          createdAt: new Date('2026-12-02T00:00:00Z'),
        }),
      ]);
      const accountLookupPort = buildAccountLookupPort([
        buildAuthSummary('accA', 'alice@example.com'),
        buildAuthSummary('accC', 'carol@example.com'),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        accountLookupPort,
      });

      const list = await service.listMonitorTeachers('mp0000000001');

      expect(teacherProfileMapper.findByMonitorProfileId).toHaveBeenCalledWith(
        'mp0000000001',
        undefined
      );
      expect(teacherProfileMapper.findAllWithDetails).not.toHaveBeenCalled();
      expect(list.map((item) => item.id)).toEqual(['tpC', 'tpA']);
      expect(list.map((item) => item.emailMasked)).toEqual([
        'ca***@example.com',
        'al***@example.com',
      ]);
      expect(accountLookupPort.findByIds).toHaveBeenCalledTimes(1);
      expect(accountLookupPort.findByIds).toHaveBeenCalledWith(['accC', 'accA']);
    });

    it('listAdminTeachers attaches pendingPriceSchedule summary when pending schedules exist', async () => {
      teacherProfileMapper.findAllWithDetails.mockResolvedValue([
        buildTeacherDetailsRecord({ id: 'tpA', accountId: null }),
        buildTeacherDetailsRecord({ id: 'tpB', accountId: null }),
      ]);
      teacherPriceScheduleMapper.findAllPending.mockResolvedValue([
        {
          id: 'tps000000001',
          teacherProfileId: 'tpA',
          fromPriceTierId: 'prt000000001',
          toPriceTierId: 'prt000000002',
          effectiveDate: '2026-12-28',
          status: 'PENDING',
          createdBy: 'adm01',
          appliedAt: null,
          cancelledAt: null,
          cancelledBy: null,
          createdAt: new Date('2026-12-05T00:00:00Z'),
          updatedAt: new Date('2026-12-05T00:00:00Z'),
          deletedAt: null,
        },
      ]);
      priceTierMapper.listAll.mockResolvedValue([
        buildPriceTierRecord({ id: 'prt000000001', points: 18, labelZh: '18点', labelEn: '18 pts' }),
        buildPriceTierRecord({ id: 'prt000000002', points: 24, labelZh: '24点', labelEn: '24 pts' }),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
      });

      const list = await service.listAdminTeachers();
      expect(list[0].pendingPriceSchedule).toEqual({
        id: 'tps000000001',
        toPriceTierId: 'prt000000002',
        toPriceTierPoints: 24,
        toPriceTierLabelZh: '24点',
        toPriceTierLabelEn: '24 pts',
        effectiveDate: '2026-12-28',
      });
      expect(list[1].pendingPriceSchedule).toBeNull();
    });

    it('TeacherProfileMapper.findByIdWithDetails queries by id and deleted_at IS NULL without excluding ON_LEAVE', async () => {
      const mapper = new TeacherProfileMapper(mockDb);
      (mockDb.getOne as jest.Mock).mockResolvedValueOnce({
        id: 'tpLeave00001',
        account_id: 'accTeacher01',
        status: 'ON_LEAVE',
        display_name: 'Leave Teacher',
        monitor_profile_id: 'mp0000000001',
        nationality_timezone: 'Asia/Manila',
        current_price_tier_id: 'prt000000001',
        intro_zh: 'Bio zh',
        intro_en: 'Bio en',
        photo_key: 'dream/teachers/photos/leave.webp',
        avatar_crop_key: null,
        avatar_crop_source_key: null,
        gallery_photos: [],
        video_key: 'dream/teachers/videos/leave.mp4',
        classin_qr_key: 'private/dream/teachers/qr/leave.webp',
        resignation_date: null,
        resignation_set_by: null,
        resignation_set_at: null,
        resigned_at: null,
        reactivated_at: null,
        reactivate_count: 0,
        created_at: new Date('2026-12-01T00:00:00Z'),
        updated_at: new Date('2026-12-01T00:00:00Z'),
        deleted_at: null,
        monitor_display_name: 'Sarah Monitor',
        price_tier_points: 18,
        price_tier_label_zh: '18 pts',
        price_tier_label_en: '18 pts',
      });

      const record = await mapper.findByIdWithDetails('tpLeave00001');
      expect(record).not.toBeNull();
      expect(record?.status).toBe('ON_LEAVE');
      expect(record?.monitorDisplayName).toBe('Sarah Monitor');
      expect(record?.priceTierPoints).toBe(18);
      const [calledSql, calledParams] = (mockDb.getOne as jest.Mock).mock.calls[0];
      expect(calledSql).toContain('WHERE tp.id = $1 AND tp.deleted_at IS NULL');
      expect(calledSql).toContain('LEFT JOIN dream.monitor_profiles');
      expect(calledSql).toContain('LEFT JOIN dream.price_tiers');
      expect(calledParams).toEqual(['tpLeave00001']);
    });

    it('getSelfProfile returns self profile with pendingPriceSchedule and active monitor, handles ON_LEAVE, and hides RESIGNED monitor', async () => {
      const monitorProfileMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      const mapperWithDetails = {
        ...teacherProfileMapper,
        findByIdWithDetails: jest.fn(),
      } as unknown as jest.Mocked<TeacherProfileMapper>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper: mapperWithDetails,
        monitorProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      // 1. Not found -> 404 TEACHER_NOT_FOUND
      (mapperWithDetails.findByIdWithDetails as jest.Mock).mockResolvedValueOnce(null);
      await expectApiError(service.getSelfProfile('tpMissing001'), 404, 'TEACHER_NOT_FOUND');

      // 2. RESIGNED -> 403 TEACHER_RESIGNED
      (mapperWithDetails.findByIdWithDetails as jest.Mock).mockResolvedValueOnce(
        buildTeacherDetailsRecord({ status: 'RESIGNED' })
      );
      await expectApiError(service.getSelfProfile('tp0000000001'), 403, 'TEACHER_RESIGNED');

      // 3. ON_LEAVE teacher with active monitor & pending schedule
      (mapperWithDetails.findByIdWithDetails as jest.Mock).mockResolvedValueOnce(
        buildTeacherDetailsRecord({
          status: 'ON_LEAVE',
          videoKey: 'dream/teachers/videos/emma.mp4',
          classinQrKey: 'private/dream/teachers/qr/emma.webp',
        })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce({
        id: 'tps000000001',
        teacherProfileId: 'tp0000000001',
        fromPriceTierId: 'prt000000001',
        toPriceTierId: 'prt000000002',
        effectiveDate: '2026-12-28',
        status: 'PENDING',
        createdBy: 'adm01',
        appliedAt: null,
        cancelledAt: null,
        cancelledBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      });
      priceTierMapper.findById.mockResolvedValueOnce(
        buildPriceTierRecord({ id: 'prt000000002', points: 24, labelZh: '24 pts', labelEn: '24 pts' })
      );
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({
          id: 'mp0000000001',
          displayName: 'Sarah Monitor',
          wechatQrKey: 'private/dream/monitors/qr/sarah.webp',
          status: 'ACTIVE',
        })
      );

      const selfProfile = await service.getSelfProfile('tp0000000001');
      expect(selfProfile.status).toBe('ON_LEAVE');
      expect(selfProfile.pendingPriceSchedule).toEqual({
        id: 'tps000000001',
        toPriceTierId: 'prt000000002',
        toPriceTierPoints: 24,
        toPriceTierLabelZh: '24 pts',
        toPriceTierLabelEn: '24 pts',
        effectiveDate: '2026-12-28',
      });
      expect(selfProfile.monitor).toEqual({
        id: 'mp0000000001',
        displayName: 'Sarah Monitor',
        wechatQrKey: 'private/dream/monitors/qr/sarah.webp',
      });

      // 4. RESIGNED monitor -> monitor: null
      (mapperWithDetails.findByIdWithDetails as jest.Mock).mockResolvedValueOnce(
        buildTeacherDetailsRecord({ monitorProfileId: 'mp0000000002' })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(null);
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mp0000000002', status: 'RESIGNED' })
      );

      const withoutMonitor = await service.getSelfProfile('tp0000000001');
      expect(withoutMonitor.pendingPriceSchedule).toBeNull();
      expect(withoutMonitor.monitor).toBeNull();
    });

    // -----------------------------------------------------------------------
    // V1.5 Monitor teacher draft, RESIGNED guard, 36-slot schema & conflict sync
    // -----------------------------------------------------------------------
    it('createMonitorTeacher locks monitorProfileId, forces accountId=null, and enforces active monitor & tier', async () => {
      const monitorProfileMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        monitorProfileMapper,
        priceTierMapper,
        staffStatusLogMapper,
        auditLogMapper,
      });

      // 1. HANDOVER_FROZEN monitor -> 403 MONITOR_HANDOVER_FROZEN
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mpFrozen0001', status: 'HANDOVER_FROZEN' })
      );
      await expectApiError(
        service.createMonitorTeacher('accMonitor01', 'mpFrozen0001', {
          displayName: 'Draft Teacher',
          currentPriceTierId: 'prt000000001',
        }),
        403,
        'MONITOR_HANDOVER_FROZEN'
      );
      expect(teacherProfileMapper.create).not.toHaveBeenCalled();

      // 2. DISABLED price tier -> 409 PRICE_TIER_DISABLED
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mp0000000001', status: 'ACTIVE' })
      );
      priceTierMapper.findById.mockResolvedValueOnce(
        buildPriceTierRecord({ id: 'prtDisabled1', status: 'DISABLED' })
      );
      await expectApiError(
        service.createMonitorTeacher('accMonitor01', 'mp0000000001', {
          displayName: 'Draft Teacher',
          currentPriceTierId: 'prtDisabled1',
        }),
        409,
        'PRICE_TIER_DISABLED'
      );
      expect(teacherProfileMapper.create).not.toHaveBeenCalled();

      // 3. Active monitor & active tier -> strips accountId/monitorProfileId overrides and forces accountId=null
      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mp0000000001', status: 'ACTIVE' })
      );
      priceTierMapper.findById.mockResolvedValueOnce(
        buildPriceTierRecord({ id: 'prt000000001', status: 'ACTIVE' })
      );
      const createdDraft = buildTeacherRecord({
        id: 'tpDraft00001',
        accountId: null,
        status: 'PENDING_BIND',
        displayName: 'Monitor Draft Teacher',
        monitorProfileId: 'mp0000000001',
      });
      teacherProfileMapper.create.mockResolvedValueOnce(createdDraft);

      const res = await service.createMonitorTeacher(
        'accMonitor01',
        'mp0000000001',
        {
          displayName: 'Monitor Draft Teacher',
          currentPriceTierId: 'prt000000001',
          accountId: 'accHijack001',
          accountEmail: 'hijack@example.com',
          monitorProfileId: 'mpOther00001',
        },
        'trace-mon-create'
      );

      expect(res.id).toBe('tpDraft00001');
      expect(teacherProfileMapper.create).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: null,
          monitorProfileId: 'mp0000000001',
          currentPriceTierId: 'prt000000001',
          displayName: 'Monitor Draft Teacher',
        }),
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER',
          entityId: 'tpDraft00001',
          toStatus: 'PENDING_BIND',
          triggerSource: 'TEACHER_CREATED',
        }),
        mockClient
      );
    });

    it('rejects RESIGNED teacher edits in updateProfile and updateWeeklyTemplate (409 TEACHER_RESIGNED_READONLY)', async () => {
      const resignedTeacher = buildTeacherRecord({ status: 'RESIGNED' });
      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(resignedTeacher);
      teacherProfileMapper.findById.mockResolvedValueOnce(resignedTeacher);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        teacherWeeklyTemplateMapper,
        auditLogMapper,
      });

      await expectApiError(
        service.updateProfile('adm01', resignedTeacher.id, { displayName: 'New Name' }),
        409,
        'TEACHER_RESIGNED_READONLY'
      );
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();

      await expectApiError(
        service.updateWeeklyTemplate('adm01', resignedTeacher.id, createEmptySlotsByDay(), 0),
        409,
        'TEACHER_RESIGNED_READONLY'
      );
      expect(teacherWeeklyTemplateMapper.upsertOptimistic).not.toHaveBeenCalled();
    });

    it('SlotsByDaySchema enforces strict 36 slots (06:00-23:30 step 30m)', () => {
      const valid = {
        ...createEmptySlotsByDay(),
        '1': ['06:00', '06:30', '12:00', '23:30'],
      };
      expect(SlotsByDaySchema.safeParse(valid).success).toBe(true);

      for (const badSlot of ['05:30', '00:00', '09:15', '24:00', '23:45']) {
        const invalid = {
          ...createEmptySlotsByDay(),
          '1': [badSlot],
        };
        expect(SlotsByDaySchema.safeParse(invalid).success).toBe(false);
      }
    });

    it('updateWeeklyTemplate detects closed occupied slots (409 WEEKLY_TEMPLATE_CONFLICTS without PII) and notifies parties when confirmed', async () => {
      const monitorProfileMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      const teacherSlotOccupancyMapper = {
        findByTeacherInRange: jest.fn(),
      } as unknown as jest.Mocked<TeacherSlotOccupancyMapper>;
      const timeslotMapper = {
        findByIds: jest.fn(),
      } as unknown as jest.Mocked<TimeslotMapper>;
      const studentProfileMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<StudentProfileMapper>;
      const classMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<ClassMapper>;
      const mockDispatchHandle = {
        notificationIds: ['ntf1'],
        recipientAccountIds: ['accTeacher01', 'accMonitor01', 'accGroupMon1', 'accParent001'],
        emailPayloads: [],
        flushed: false,
      };
      const m4NotificationPort: jest.Mocked<M4NotificationPort> = {
        isReady: jest.fn().mockReturnValue(true),
        enqueueInTx: jest.fn().mockResolvedValue(mockDispatchHandle),
        flushPostCommit: jest.fn().mockResolvedValue(undefined),
      };

      const teacher = buildTeacherRecord({
        id: 'tp0000000001',
        accountId: 'accTeacher01',
        displayName: 'Emma Johnson',
        monitorProfileId: 'mp0000000001',
      });
      const prevTemplate: TeacherWeeklyTemplateRecord = {
        id: 'twt000000001',
        teacherProfileId: teacher.id,
        slotsByDay: {
          ...createEmptySlotsByDay(),
          '1': ['09:00', '09:30', '10:00'], // Monday (ISO weekday '1')
        },
        version: 1,
        updatedBy: 'accTeacher01',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const nextSlots = {
        ...createEmptySlotsByDay(),
        '1': ['10:00'], // Closed Monday 09:00 and 09:30
      };

      // 2026-12-07 is Monday ('1')
      const occupancies = [
        {
          id: 'occ1',
          teacherId: teacher.id,
          lessonDate: '2026-12-07',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-07T01:00:00Z'),
          lessonEndAt: new Date('2026-12-07T01:30:00Z'),
          occupancyKind: 'LESSON_PRIMARY' as const,
          timeslotId: 'ts1v1_000001',
          renewalOrderId: null,
          holdStudentProfileId: null,
          holdClassId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 'occ2',
          teacherId: teacher.id,
          lessonDate: '2026-12-07',
          slotStartAt: '09:30',
          slotEndAt: '10:00',
          lessonStartAt: new Date('2026-12-07T01:30:00Z'),
          lessonEndAt: new Date('2026-12-07T02:00:00Z'),
          occupancyKind: 'RENEWAL_HOLD' as const,
          timeslotId: null,
          renewalOrderId: 'ordGrp000001',
          holdStudentProfileId: null,
          holdClassId: 'clsGroup0001',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];

      teacherProfileMapper.findById.mockResolvedValue(teacher);
      teacherWeeklyTemplateMapper.findByTeacherId.mockResolvedValue(prevTemplate);
      teacherSlotOccupancyMapper.findByTeacherInRange.mockResolvedValue(occupancies);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        monitorProfileMapper,
        teacherWeeklyTemplateMapper,
        teacherSlotOccupancyMapper,
        timeslotMapper,
        studentProfileMapper,
        classMapper,
        auditLogMapper,
        m4NotificationPort,
        now: () => Date.UTC(2026, 11, 6, 4, 0, 0),
      });

      // 1. Without confirmConflicts -> 409 WEEKLY_TEMPLATE_CONFLICTS with zero PII
      const err = await expectApiError(
        service.updateWeeklyTemplate('accAdmin0001', teacher.id, nextSlots, 1, 'trace-1'),
        409,
        'WEEKLY_TEMPLATE_CONFLICTS'
      );
      expect((err as ApiError & { details?: unknown }).details).toEqual({
        conflictCount: 2,
        closedSlotCount: 2,
      });
      expect(teacherWeeklyTemplateMapper.upsertOptimistic).not.toHaveBeenCalled();

      // 2. With confirmConflicts: true -> saves template and dispatches deduplicated M4 notifications
      const updatedTemplate: TeacherWeeklyTemplateRecord = {
        ...prevTemplate,
        slotsByDay: nextSlots,
        version: 2,
        updatedBy: 'accAdmin0001',
      };
      teacherWeeklyTemplateMapper.upsertOptimistic.mockResolvedValueOnce(updatedTemplate);
      timeslotMapper.findByIds.mockResolvedValueOnce([
        {
          id: 'ts1v1_000001',
          slotKind: 'ONE_ON_ONE',
          status: 'SCHEDULED',
          orderId: 'ord1v1_00001',
          studentProfileId: 'stuOrig00001',
          actualStudentProfileId: 'stuActual001',
          classId: null,
          holderAccountId: 'accMonitor01',
          priceTierPoints: 18,
          extraPrepFeePoints: 0,
          totalPoints: 18,
          scheduleKind: 'FIXED',
          cancelledReason: null,
          lessonDate: '2026-12-07',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-07T01:00:00Z'),
          lessonEndAt: new Date('2026-12-07T01:30:00Z'),
          originalTeacherId: teacher.id,
          currentTeacherId: teacher.id,
          leaveState: 'NONE',
          scheduleBatchId: null,
          completedAt: null,
          transferNote: null,
          handoverTransferOrderId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);
      monitorProfileMapper.findById.mockImplementation(async (id: string) => {
        if (id === 'mp0000000001') {
          return buildMonitorRecord({ id: 'mp0000000001', accountId: 'accMonitor01' });
        }
        if (id === 'mpGroup00001') {
          return buildMonitorRecord({ id: 'mpGroup00001', accountId: 'accGroupMon1' });
        }
        return null;
      });
      classMapper.findById.mockResolvedValueOnce({
        id: 'clsGroup0001',
        name: 'Phonics Group',
        shortName: 'PG1',
        monitorProfileId: 'mpGroup00001',
        teacherProfileId: teacher.id,
        maxStudents: 3,
        feePointsPerLesson: 10,
        status: 'ACTIVE',
        hasEverOrdered: true,
        firstScheduledAt: null,
        autoRenewalPaused: false,
        createdBy: 'accGroupMon1',
        dissolveReason: null,
        dissolveDisposition: null,
        dissolveRemark: null,
        dissolvedAt: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      });
      studentProfileMapper.findById.mockResolvedValueOnce({
        id: 'stuActual001',
        accountId: 'accParent001',
        nickname: 'SecretStudentNick',
      } as unknown as StudentProfileRecord);

      const saved = await service.updateWeeklyTemplate(
        'accAdmin0001',
        teacher.id,
        nextSlots,
        1,
        'trace-2',
        { confirmConflicts: true }
      );

      expect(saved.version).toBe(2);
      expect(m4NotificationPort.enqueueInTx).toHaveBeenCalledTimes(1);
      const enqueuedItems = m4NotificationPort.enqueueInTx.mock.calls[0][1];
      expect(enqueuedItems).toHaveLength(4);
      expect(enqueuedItems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            recipientAccountId: 'accTeacher01',
            businessView: 'TEACHER',
            controlledTag: 'CLASS_COLLABORATION',
            cardSurface: 'WARNING_YELLOW',
            sendEmail: false,
            dedupKey: `WEEKLY_TEMPLATE_CLOSE:${teacher.id}:2_TEACHER_accTeacher01`,
          }),
          expect.objectContaining({
            recipientAccountId: 'accMonitor01',
            businessView: 'MONITOR',
            controlledTag: 'CLASS_COLLABORATION',
            cardSurface: 'WARNING_YELLOW',
            sendEmail: false,
            dedupKey: `WEEKLY_TEMPLATE_CLOSE:${teacher.id}:2_MONITOR_accMonitor01`,
          }),
          expect.objectContaining({
            recipientAccountId: 'accGroupMon1',
            businessView: 'GROUP_MASTER',
            controlledTag: 'CLASS_COLLABORATION',
            cardSurface: 'WARNING_YELLOW',
            sendEmail: false,
            dedupKey: `WEEKLY_TEMPLATE_CLOSE:${teacher.id}:2_GROUP_MASTER_accGroupMon1`,
          }),
          expect.objectContaining({
            recipientAccountId: 'accParent001',
            businessView: 'PARENT',
            controlledTag: 'CLASS_COLLABORATION',
            cardSurface: 'WARNING_YELLOW',
            sendEmail: false,
            dedupKey: `WEEKLY_TEMPLATE_CLOSE:${teacher.id}:2_PARENT_accParent001`,
          }),
        ])
      );
      for (const item of enqueuedItems) {
        expect(item.bodyEn).not.toContain('SecretStudentNick');
        expect(item.bodyZh).not.toContain('SecretStudentNick');
      }
      expect(m4NotificationPort.flushPostCommit).toHaveBeenCalledWith(mockDispatchHandle);
    });
  });

  // =========================================================================
  // MonitorService
  // =========================================================================
  describe('MonitorService', () => {
    it('throws 503 GUARD_NOT_READY on resignation when FailClosed stub is active', async () => {
      const service = new MonitorService({
        db: mockDb,
        staffLifecycleGuardPort: new FailClosedStaffLifecycleGuardStub(),
      });

      await expectApiError(
        service.startOrCompleteResignation('adm01', 'mp0000000001'),
        503,
        'GUARD_NOT_READY'
      );
    });

    it('listMonitors attaches masked emails via a single batch call and degrades on failure', async () => {
      const monitorProfileMapper = {
        listAll: jest.fn().mockResolvedValue([
          buildMonitorRecord({ id: 'mp1', accountId: 'accM1' }),
          buildMonitorRecord({ id: 'mp2', accountId: 'accM2' }),
        ]),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      const accountLookupPort: jest.Mocked<AuthAccountPort> = {
        findByEmail: jest.fn(),
        findByIds: jest.fn().mockResolvedValue(
          new Map<string, AuthAccountSummary>([
            [
              'accM1',
              {
                id: 'accM1',
                email: 'monitor.one@example.com',
                nickname: null,
                emailConfirmedAt: new Date('2026-11-01T00:00:00Z'),
                bannedUntil: null,
                lockedUntil: null,
                deletedAt: null,
                accountStatus: 'ACTIVE',
              },
            ],
            [
              'accM2',
              {
                id: 'accM2',
                email: 'monitor.two@example.com',
                nickname: null,
                emailConfirmedAt: new Date('2026-11-01T00:00:00Z'),
                bannedUntil: null,
                lockedUntil: null,
                deletedAt: null,
                accountStatus: 'ACTIVE',
              },
            ],
          ])
        ),
        deactivateAccountAndRevokeSessions: jest.fn(),
      };

      const service = new MonitorService({
        db: mockDb,
        monitorProfileMapper,
        accountLookupPort,
      });

      const list = await service.listMonitors();
      expect(list.map((item) => item.emailMasked)).toEqual([
        'mo***@example.com',
        'mo***@example.com',
      ]);
      expect(accountLookupPort.findByIds).toHaveBeenCalledTimes(1);
      expect(accountLookupPort.findByIds).toHaveBeenCalledWith(['accM1', 'accM2']);

      accountLookupPort.findByIds.mockRejectedValueOnce(new Error('auth-core unavailable'));
      const degraded = await service.listMonitors();
      expect(degraded.map((item) => item.emailMasked)).toEqual([null, null]);
    });

    it('listMonitors degrades to null emailMasked when the account lookup port is absent', async () => {
      const monitorProfileMapper = {
        listAll: jest
          .fn()
          .mockResolvedValue([buildMonitorRecord({ id: 'mp1', accountId: 'accM1' })]),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      const service = new MonitorService({
        db: mockDb,
        monitorProfileMapper,
      });

      const list = await service.listMonitors();
      expect(list[0].emailMasked).toBeNull();
    });
  });

  // =========================================================================
  // V1.3 MonitorService.updateProfile
  // =========================================================================
  describe('MonitorService.updateProfile', () => {
    let monitorProfileMapper: jest.Mocked<MonitorProfileMapper>;
    let auditLogMapper: jest.Mocked<AuditLogMapper>;
    let staffStatusLogMapper: jest.Mocked<StaffStatusLogMapper>;
    let service: MonitorService;

    beforeEach(() => {
      monitorProfileMapper = {
        findByIdForUpdate: jest.fn(),
        update: jest.fn(),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;
      staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;
      service = new MonitorService({
        db: mockDb,
        monitorProfileMapper,
        auditLogMapper,
        staffStatusLogMapper,
      });
    });

    it('updates all three fields together and audits the field-level diff', async () => {
      const existing = buildMonitorRecord();
      const updated = buildMonitorRecord({
        displayName: 'Sarah Updated',
        phone: '+8613900000002',
        wechatQrKey: 'dream/monitors/qr/sarah_v2.png',
      });
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(existing);
      monitorProfileMapper.update.mockResolvedValue(updated);

      const res = await service.updateProfile(
        'adm000000001',
        'mp0000000001',
        {
          displayName: 'Sarah Updated',
          phone: '+8613900000002',
          wechatQrKey: 'dream/monitors/qr/sarah_v2.png',
        },
        'trace-profile-1'
      );

      expect(res).toBe(updated);
      expect(monitorProfileMapper.findByIdForUpdate).toHaveBeenCalledWith(
        'mp0000000001',
        mockClient
      );
      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        'mp0000000001',
        {
          displayName: 'Sarah Updated',
          phone: '+8613900000002',
          wechatQrKey: 'dream/monitors/qr/sarah_v2.png',
        },
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          actorAccountId: 'adm000000001',
          module: 'M1B',
          action: 'MONITOR_PROFILE_UPDATED',
          targetType: 'monitor_profile',
          targetId: 'mp0000000001',
          beforeState: {
            displayName: 'Sarah Monitor',
            phone: '+8613800000001',
            wechatQrKey: 'dream/monitors/qr/sarah.png',
          },
          afterState: {
            displayName: 'Sarah Updated',
            phone: '+8613900000002',
            wechatQrKey: 'dream/monitors/qr/sarah_v2.png',
          },
          traceId: 'trace-profile-1',
        }),
        mockClient
      );
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
    });

    it('keeps fields that were not explicitly provided', async () => {
      const existing = buildMonitorRecord();
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(existing);
      monitorProfileMapper.update.mockResolvedValue(
        buildMonitorRecord({ displayName: 'Sarah Renamed' })
      );

      const res = await service.updateProfile('adm000000001', 'mp0000000001', {
        displayName: 'Sarah Renamed',
      });

      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        'mp0000000001',
        { displayName: 'Sarah Renamed' },
        mockClient
      );
      expect(res.displayName).toBe('Sarah Renamed');
      expect(res.phone).toBe('+8613800000001');
      expect(res.wechatQrKey).toBe('dream/monitors/qr/sarah.png');
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          beforeState: { displayName: 'Sarah Monitor' },
          afterState: { displayName: 'Sarah Renamed' },
        }),
        mockClient
      );
    });

    it('clears phone and wechatQrKey when null is provided', async () => {
      const existing = buildMonitorRecord();
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(existing);
      monitorProfileMapper.update.mockResolvedValue(
        buildMonitorRecord({ phone: null, wechatQrKey: null })
      );

      const res = await service.updateProfile('adm000000001', 'mp0000000001', {
        displayName: 'Sarah Monitor',
        phone: null,
        wechatQrKey: null,
      });

      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        'mp0000000001',
        { displayName: 'Sarah Monitor', phone: null, wechatQrKey: null },
        mockClient
      );
      expect(res.phone).toBeNull();
      expect(res.wechatQrKey).toBeNull();
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          beforeState: {
            phone: '+8613800000001',
            wechatQrKey: 'dream/monitors/qr/sarah.png',
          },
          afterState: { phone: null, wechatQrKey: null },
        }),
        mockClient
      );
    });

    it('allows editing while HANDOVER_FROZEN', async () => {
      const existing = buildMonitorRecord({ status: 'HANDOVER_FROZEN' });
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(existing);
      monitorProfileMapper.update.mockResolvedValue(
        buildMonitorRecord({ status: 'HANDOVER_FROZEN', displayName: 'Sarah Updated' })
      );

      const res = await service.updateProfile('adm000000001', 'mp0000000001', {
        displayName: 'Sarah Updated',
      });

      expect(res.status).toBe('HANDOVER_FROZEN');
      expect(monitorProfileMapper.update).toHaveBeenCalled();
    });

    it('rejects editing a RESIGNED profile with 409 MONITOR_EDIT_FORBIDDEN', async () => {
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildMonitorRecord({ status: 'RESIGNED' })
      );

      await expectApiError(
        service.updateProfile('adm000000001', 'mp0000000001', { displayName: 'Sarah Updated' }),
        409,
        'MONITOR_EDIT_FORBIDDEN'
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('returns 404 MONITOR_NOT_FOUND when the profile does not exist', async () => {
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(null);

      await expectApiError(
        service.updateProfile('adm000000001', 'mp0000000012', { displayName: 'Nobody' }),
        404,
        'MONITOR_NOT_FOUND'
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('does not write an audit log when no tracked field changes', async () => {
      const existing = buildMonitorRecord();
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(existing);
      monitorProfileMapper.update.mockResolvedValue(buildMonitorRecord());

      const res = await service.updateProfile('adm000000001', 'mp0000000001', {
        displayName: existing.displayName,
        phone: existing.phone,
        wechatQrKey: existing.wechatQrKey,
      });

      expect(res.displayName).toBe('Sarah Monitor');
      expect(monitorProfileMapper.update).toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // MonitorHandoverWorkflow
  // =========================================================================
  describe('MonitorHandoverWorkflow', () => {
    it('atomically freezes departing monitor, reassigns teachers and M1A trial students, and writes logs', async () => {
      const fromMonitor = buildMonitorRecord({ id: 'mp0000000001', accountId: 'accMonitor01' });
      const toMonitor = buildMonitorRecord({ id: 'mp0000000002', accountId: 'accMonitor02' });
      const frozenMonitor = buildMonitorRecord({
        id: 'mp0000000001',
        accountId: 'accMonitor01',
        status: 'HANDOVER_FROZEN',
      });

      const monitorProfileMapper = {
        findByIdForUpdate: jest
          .fn()
          .mockResolvedValueOnce(fromMonitor)
          .mockResolvedValueOnce(toMonitor),
        update: jest.fn().mockResolvedValue(frozenMonitor),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      const teacherProfileMapper = {
        reassignTeachersToMonitor: jest
          .fn()
          .mockResolvedValue([buildTeacherRecord({ monitorProfileId: 'mp0000000002' })]),
      } as unknown as jest.Mocked<TeacherProfileMapper>;

      const trialProfile: StudentProfileRecord = {
        id: 'sp0000000001',
        accountId: null,
        status: 'UNBOUND',
        realName: '',
        englishName: 'Leo',
        surnameInitial: 'W',
        age: 7,
        nickname: 'LeoW07',
        nicknameSuffix: '',
        gender: 'male',
        birthDate: null,
        avatarKey: null,
        preferredCourseTypeIds: [],
        archiveReasonType: null,
        preferredScheduleSlots: [],
        studentNote: '',
        noteVersion: 1,
        schedulePrefVersion: 1,
        trialOwnerMonitorId: 'mp0000000002',
        trialContact: '13800001111',
        contactInfo: '13800001111',
        classinQrKey: null,
        claimedAt: null,
        archivedAt: null,
        reactivatedAt: null,
        reactivateCount: 0,
        lastTrialTsSettledAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };

      const studentProfileMapper = {
        reassignTrialOwner: jest.fn().mockResolvedValue([trialProfile]),
      } as unknown as jest.Mocked<StudentProfileMapper>;

      const studentProfileStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StudentProfileStatusLogMapper>;

      const staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;

      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;

      const trialStudentService = new TrialStudentService({
        db: mockDb,
        studentProfileMapper,
        studentProfileStatusLogMapper,
        auditLogMapper,
        staffAccountCheckPort: {
          checkEmailForTrialClaim: jest.fn(),
        },
      });

      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };

      const workflow = new MonitorHandoverWorkflow({
        db: mockDb,
        monitorProfileMapper,
        teacherProfileMapper,
        trialStudentService,
        staffStatusLogMapper,
        auditLogMapper,
        staffRoleInvalidationPort: invalidationPort,
      });

      const result = await workflow.executeHandover(
        'adm01',
        'mp0000000001',
        'mp0000000002',
        'Monitor resignation handover',
        'trace-handover-1'
      );

      expect(mockDb.executeTx).toHaveBeenCalledTimes(1);
      expect(result.fromMonitor.status).toBe('HANDOVER_FROZEN');
      expect(result.reassignedTeacherCount).toBe(1);
      expect(result.reassignedTrialStudentCount).toBe(1);
      expect(teacherProfileMapper.reassignTeachersToMonitor).toHaveBeenCalledWith(
        'mp0000000001',
        'mp0000000002',
        mockClient
      );
      expect(studentProfileMapper.reassignTrialOwner).toHaveBeenCalledWith(
        'mp0000000001',
        'mp0000000002',
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'MONITOR',
          entityId: 'mp0000000001',
          fromStatus: 'ACTIVE',
          toStatus: 'HANDOVER_FROZEN',
          triggerSource: 'MONITOR_HANDOVER',
        }),
        mockClient
      );
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accMonitor01']);
    });
  });

  describe('Email Lookup & accountEmail Resolution', () => {
    function buildAuthAccount(overrides: Partial<AuthAccountSummary> = {}): AuthAccountSummary {
      return {
        id: 'accLookup001',
        email: 'alex.staff@example.com',
        nickname: null,
        emailConfirmedAt: new Date('2026-11-01T00:00:00Z'),
        bannedUntil: null,
        lockedUntil: null,
        deletedAt: null,
        accountStatus: 'ACTIVE',
        ...overrides,
      };
    }

    it('MonitorService.lookupAccountByEmail throws 503 GUARD_NOT_READY when port is missing', async () => {
      const service = new MonitorService({ db: createMockDb(createMockClient()) });
      await expectApiError(
        service.lookupAccountByEmail({ email: 'alex.staff@example.com' }),
        503,
        'GUARD_NOT_READY'
      );
    });

    it('MonitorService.lookupAccountByEmail returns NOT_FOUND, ACCOUNT_BANNED, and monitor eligibility states', async () => {
      const mockClient = createMockClient();
      const mockDb = createMockDb(mockClient);
      const accountLookupPort: jest.Mocked<AuthAccountPort> = {
        findByEmail: jest.fn(),
        findByIds: jest.fn(),
        deactivateAccountAndRevokeSessions: jest.fn(),
      };
      const monitorProfileMapper = {
        findByAccountId: jest.fn(),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      const service = new MonitorService({
        db: mockDb,
        monitorProfileMapper,
        accountLookupPort,
      });

      // NOT_FOUND
      accountLookupPort.findByEmail.mockResolvedValueOnce(null);
      expect(await service.lookupAccountByEmail('missing@example.com')).toEqual({
        found: false,
        eligibility: 'NOT_FOUND',
      });

      // ACCOUNT_BANNED
      accountLookupPort.findByEmail.mockResolvedValueOnce(
        buildAuthAccount({ accountStatus: 'BANNED' })
      );
      expect(await service.lookupAccountByEmail({ email: 'alex.staff@example.com' })).toEqual({
        found: true,
        eligibility: 'ACCOUNT_BANNED',
        accountId: 'accLookup001',
        emailMasked: 'al***@example.com',
      });

      // ALREADY_ACTIVE_MONITOR
      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      monitorProfileMapper.findByAccountId.mockResolvedValueOnce({
        id: 'mp0000000010',
        accountId: 'accLookup001',
        status: 'ACTIVE',
        displayName: 'Alex Monitor',
      } as MonitorProfileRecord);
      expect(await service.lookupAccountByEmail({ email: 'alex.staff@example.com' })).toEqual({
        found: true,
        eligibility: 'ALREADY_ACTIVE_MONITOR',
        accountId: 'accLookup001',
        emailMasked: 'al***@example.com',
        displayName: 'Alex Monitor',
        existingProfileId: 'mp0000000010',
      });

      // HANDOVER_FROZEN
      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      monitorProfileMapper.findByAccountId.mockResolvedValueOnce({
        id: 'mp0000000010',
        accountId: 'accLookup001',
        status: 'HANDOVER_FROZEN',
        displayName: 'Alex Monitor',
      } as MonitorProfileRecord);
      expect(await service.lookupAccountByEmail({ email: 'alex.staff@example.com' })).toMatchObject({
        found: true,
        eligibility: 'HANDOVER_FROZEN',
      });

      // ELIGIBLE_REHIRE
      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      monitorProfileMapper.findByAccountId.mockResolvedValueOnce({
        id: 'mp0000000010',
        accountId: 'accLookup001',
        status: 'RESIGNED',
        displayName: 'Alex Monitor',
      } as MonitorProfileRecord);
      expect(await service.lookupAccountByEmail({ email: 'alex.staff@example.com' })).toMatchObject({
        found: true,
        eligibility: 'ELIGIBLE_REHIRE',
      });

      // ELIGIBLE
      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      monitorProfileMapper.findByAccountId.mockResolvedValueOnce(null);
      expect(await service.lookupAccountByEmail({ email: 'alex.staff@example.com' })).toEqual({
        found: true,
        eligibility: 'ELIGIBLE',
        accountId: 'accLookup001',
        emailMasked: 'al***@example.com',
      });
    });

    it('MonitorService.appointMonitor resolves accountEmail and rejects missing/banned accounts', async () => {
      const mockClient = createMockClient();
      const mockDb = createMockDb(mockClient);
      const accountLookupPort: jest.Mocked<AuthAccountPort> = {
        findByEmail: jest.fn(),
        findByIds: jest.fn(),
        deactivateAccountAndRevokeSessions: jest.fn(),
      };
      const monitorProfileMapper = {
        findByAccountId: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'mp0000000099',
          accountId: 'accLookup001',
          status: 'ACTIVE',
          displayName: 'Alex Monitor',
        }),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      const staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;

      const service = new MonitorService({
        db: mockDb,
        monitorProfileMapper,
        staffStatusLogMapper,
        auditLogMapper,
        accountLookupPort,
      });

      accountLookupPort.findByEmail.mockResolvedValueOnce(null);
      await expectApiError(
        service.appointMonitor('adm01', {
          accountEmail: 'missing@example.com',
          displayName: 'Alex Monitor',
        }),
        404,
        'ACCOUNT_NOT_FOUND'
      );

      accountLookupPort.findByEmail.mockResolvedValueOnce(
        buildAuthAccount({ accountStatus: 'BANNED' })
      );
      await expectApiError(
        service.appointMonitor('adm01', {
          accountEmail: 'alex.staff@example.com',
          displayName: 'Alex Monitor',
        }),
        400,
        'ACCOUNT_BANNED'
      );

      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      const appointed = await service.appointMonitor('adm01', {
        accountEmail: 'ALEX.STAFF@example.com',
        displayName: 'Alex Monitor',
      });
      expect(accountLookupPort.findByEmail).toHaveBeenLastCalledWith('alex.staff@example.com');
      expect(appointed.accountId).toBe('accLookup001');
    });

    it('TeacherService.lookupAccountByEmail returns teacher eligibility states', async () => {
      const mockClient = createMockClient();
      const mockDb = createMockDb(mockClient);
      const accountLookupPort: jest.Mocked<AuthAccountPort> = {
        findByEmail: jest.fn(),
        findByIds: jest.fn(),
        deactivateAccountAndRevokeSessions: jest.fn(),
      };
      const teacherProfileMapper = {
        findByAccountId: jest.fn(),
      } as unknown as jest.Mocked<TeacherProfileMapper>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        accountLookupPort,
      });

      accountLookupPort.findByEmail.mockResolvedValueOnce(null);
      expect(await service.lookupAccountByEmail({ email: 'missing@example.com' })).toEqual({
        found: false,
        eligibility: 'NOT_FOUND',
      });

      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      teacherProfileMapper.findByAccountId.mockResolvedValueOnce(
        buildTeacherRecord({ id: 'tp0000000022', accountId: 'accLookup001', status: 'ACTIVE' })
      );
      expect(await service.lookupAccountByEmail({ email: 'alex.staff@example.com' })).toEqual({
        found: true,
        eligibility: 'ALREADY_BOUND_TEACHER',
        accountId: 'accLookup001',
        emailMasked: 'al***@example.com',
        displayName: 'Emma Johnson',
        existingProfileId: 'tp0000000022',
      });

      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      teacherProfileMapper.findByAccountId.mockResolvedValueOnce(
        buildTeacherRecord({ id: 'tp0000000022', accountId: 'accLookup001', status: 'RESIGNED' })
      );
      expect(await service.lookupAccountByEmail({ email: 'alex.staff@example.com' })).toMatchObject({
        found: true,
        eligibility: 'ELIGIBLE_REHIRE',
      });

      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      teacherProfileMapper.findByAccountId.mockResolvedValueOnce(null);
      expect(await service.lookupAccountByEmail({ email: 'alex.staff@example.com' })).toEqual({
        found: true,
        eligibility: 'ELIGIBLE',
        accountId: 'accLookup001',
        emailMasked: 'al***@example.com',
      });
    });

    it('TeacherService.createTeacher resolves accountEmail when accountId is omitted', async () => {
      const mockClient = createMockClient();
      const mockDb = createMockDb(mockClient);
      const accountLookupPort: jest.Mocked<AuthAccountPort> = {
        findByEmail: jest.fn(),
        findByIds: jest.fn(),
        deactivateAccountAndRevokeSessions: jest.fn(),
      };
      const teacherProfileMapper = {
        findByAccountId: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockResolvedValue(buildTeacherRecord({ id: 'tp0000000099', accountId: 'accLookup001' })),
      } as unknown as jest.Mocked<TeacherProfileMapper>;
      const staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        staffStatusLogMapper,
        auditLogMapper,
        accountLookupPort,
      });

      accountLookupPort.findByEmail.mockResolvedValueOnce(null);
      await expectApiError(
        service.createTeacher('adm01', {
          accountEmail: 'missing@example.com',
          displayName: 'Alex Teacher',
        }),
        404,
        'ACCOUNT_NOT_FOUND'
      );

      accountLookupPort.findByEmail.mockResolvedValueOnce(buildAuthAccount());
      const created = await service.createTeacher('adm01', {
        accountEmail: 'alex.staff@example.com',
        displayName: 'Alex Teacher',
      });
      expect(created.accountId).toBe('accLookup001');
      expect(teacherProfileMapper.create).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'accLookup001' }),
        mockClient
      );
    });
  });
});
