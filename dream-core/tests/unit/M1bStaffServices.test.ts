/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  AuthAccountPort,
  AuthAccountSummary,
  ClassMapper,
  CourseOrderMapper,
  FailClosedPriceTierUsageCheckStub,
  GroupClassRecord,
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
    priceTierIcon: '🍭',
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
    isPlatformDirect: false,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function buildGroupClassRecord(
  overrides: Partial<GroupClassRecord> = {}
): GroupClassRecord {
  return {
    id: 'cls000000001',
    name: 'Phonics Group A',
    shortName: 'PGA',
    monitorProfileId: 'mp0000000001',
    teacherProfileId: 'tp0000000001',
    maxStudents: 3,
    feePointsPerLesson: 10,
    status: 'ACTIVE',
    hasEverOrdered: true,
    firstScheduledAt: null,
    autoRenewalPaused: false,
    dissolveReason: null,
    dissolveDisposition: null,
    dissolveRemark: null,
    dissolvedAt: null,
    archivedAt: null,
    createdBy: 'accMonitor01',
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
        service.createTier('adm01', { points: 20, icon: '🍬', labelZh: '20', labelEn: '20' }),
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
    let monitorProfileMapper: jest.Mocked<MonitorProfileMapper>;
    let courseOrderMapper: jest.Mocked<CourseOrderMapper>;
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
        activateFromInactive: jest.fn(),
        softDeleteInactive: jest.fn(),
      } as unknown as jest.Mocked<TeacherProfileMapper>;

      monitorProfileMapper = {
        findById: jest.fn(),
        findPlatformDirect: jest.fn().mockResolvedValue(
          buildMonitorRecord({
            id: 'monPlat00001',
            accountId: 'accAdminPlat',
            displayName: 'Platform Direct',
            isPlatformDirect: true,
          })
        ),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      priceTierMapper = {
        findById: jest.fn(),
        listAll: jest.fn(),
      } as unknown as jest.Mocked<PriceTierMapper>;

      courseOrderMapper = {
        listByFilter: jest.fn(),
      } as unknown as jest.Mocked<CourseOrderMapper>;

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

    it('getPublicList filters out RESIGNED, hides classinQrKey, and exposes hasClassinQr', async () => {
      teacherProfileMapper.findPublicList.mockResolvedValue([
        buildTeacherDetailsRecord({
          id: 'tp01',
          status: 'ACTIVE',
          classinQrKey: 'private/dream/teachers/qr/tp01.webp',
        }),
        buildTeacherDetailsRecord({ id: 'tp02', status: 'RESIGNED' }),
        buildTeacherDetailsRecord({ id: 'tp03', status: 'ACTIVE', classinQrKey: null }),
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      const list = await service.getPublicList();
      expect(teacherProfileMapper.findPublicList).toHaveBeenCalledWith('2026-12-14', undefined);
      expect(list).toHaveLength(2);
      expect(list[0].id).toBe('tp01');
      expect(list[0].hasClassinQr).toBe(true);
      expect('classinQrKey' in (list[0] as unknown as Record<string, unknown>)).toBe(false);
      expect(list[1].id).toBe('tp03');
      expect(list[1].hasClassinQr).toBe(false);
      expect((list[0] as unknown as Record<string, unknown>).accountId).toBeUndefined();
      expect((list[0] as unknown as Record<string, unknown>).avatarCropSourceKey).toBeUndefined();
      expect((list[0] as unknown as Record<string, unknown>).resignationSetBy).toBeUndefined();
      expect((list[0] as unknown as Record<string, unknown>).emailMasked).toBeUndefined();
    });

    it('getClassinQrKeyForParent returns key for a parent with a PAID ONE_ON_ONE order', async () => {
      teacherProfileMapper.findById.mockResolvedValue(
        buildTeacherRecord({
          status: 'ACTIVE',
          classinQrKey: 'private/dream/teachers/qr/tp01.webp',
        })
      );
      courseOrderMapper.listByFilter.mockResolvedValue([{ id: 'ord000000001' } as never]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        courseOrderMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      await expect(service.getClassinQrKeyForParent('accParent001', 'tp0000000001')).resolves.toEqual({
        key: 'private/dream/teachers/qr/tp01.webp',
      });
      expect(courseOrderMapper.listByFilter).toHaveBeenCalledWith({
        parentAccountId: 'accParent001',
        status: 'PAID',
        orderKind: 'ONE_ON_ONE',
        limit: 1,
      });
    });

    it('getClassinQrKeyForParent rejects no order / group-only / non-PAID with 403 CLASSIN_QR_REQUIRES_PURCHASE', async () => {
      teacherProfileMapper.findById.mockResolvedValue(
        buildTeacherRecord({
          status: 'ACTIVE',
          classinQrKey: 'private/dream/teachers/qr/tp01.webp',
        })
      );
      courseOrderMapper.listByFilter.mockResolvedValue([]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        courseOrderMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      await expectApiError(
        service.getClassinQrKeyForParent('accParent001', 'tp0000000001'),
        403,
        'CLASSIN_QR_REQUIRES_PURCHASE'
      );
      expect(courseOrderMapper.listByFilter).toHaveBeenCalledWith({
        parentAccountId: 'accParent001',
        status: 'PAID',
        orderKind: 'ONE_ON_ONE',
        limit: 1,
      });
    });

    it('getClassinQrKeyForParent returns 404 TEACHER_NOT_FOUND for missing or RESIGNED teacher', async () => {
      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        courseOrderMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      teacherProfileMapper.findById.mockResolvedValueOnce(null);
      await expectApiError(
        service.getClassinQrKeyForParent('accParent001', 'tpMissing'),
        404,
        'TEACHER_NOT_FOUND'
      );

      teacherProfileMapper.findById.mockResolvedValueOnce(
        buildTeacherRecord({
          status: 'RESIGNED',
          classinQrKey: 'private/dream/teachers/qr/tp01.webp',
        })
      );
      await expectApiError(
        service.getClassinQrKeyForParent('accParent001', 'tpResigned'),
        404,
        'TEACHER_NOT_FOUND'
      );
      expect(courseOrderMapper.listByFilter).not.toHaveBeenCalled();
    });

    it('getClassinQrKeyForParent returns 404 CLASSIN_QR_NOT_SET when teacher has no QR', async () => {
      teacherProfileMapper.findById.mockResolvedValue(
        buildTeacherRecord({ status: 'ACTIVE', classinQrKey: null })
      );

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        courseOrderMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      await expectApiError(
        service.getClassinQrKeyForParent('accParent001', 'tp0000000001'),
        404,
        'CLASSIN_QR_NOT_SET'
      );
      expect(courseOrderMapper.listByFilter).not.toHaveBeenCalled();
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

    it('rejects same-price schedule and immediate changes with 409 PRICE_UNCHANGED and no writes/notifications', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ currentPriceTierId: 'prt000000001' })
      );
      const timeslotMapper = {
        listFixedLessonParentAccountIdsByTeacher: jest.fn(),
      } as unknown as jest.Mocked<TimeslotMapper>;
      const m4NotificationPort = {
        isReady: jest.fn().mockReturnValue(true),
        enqueueInTx: jest.fn(),
        flushPostCommit: jest.fn(),
      } as unknown as jest.Mocked<M4NotificationPort>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        timeslotMapper,
        m4NotificationPort,
        now: () => Date.UTC(2026, 11, 5, 4, 0, 0),
      });

      await expectApiError(
        service.scheduleNextCyclePrice('adm01', 'tp0000000001', 'prt000000001'),
        409,
        'PRICE_UNCHANGED'
      );
      await expectApiError(
        service.updateImmediatePrice('adm01', 'tp0000000001', 'prt000000001'),
        409,
        'PRICE_UNCHANGED'
      );

      expect(teacherPriceScheduleMapper.createPending).not.toHaveBeenCalled();
      expect(teacherPriceScheduleMapper.cancelPending).not.toHaveBeenCalled();
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(m4NotificationPort.enqueueInTx).not.toHaveBeenCalled();
      expect(m4NotificationPort.flushPostCommit).not.toHaveBeenCalled();
      expect(timeslotMapper.listFixedLessonParentAccountIdsByTeacher).not.toHaveBeenCalled();
    });

    it('rejects confirmOverwrite when the pending schedule already targets the requested tier', async () => {
      const teacher = buildTeacherRecord({ currentPriceTierId: 'prt000000001' });
      const pending: TeacherPriceScheduleRecord = {
        id: 'tps000000001',
        teacherProfileId: teacher.id,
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
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      priceTierMapper.findById.mockResolvedValue(
        buildPriceTierRecord({ id: 'prt000000002', points: 24 })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(pending);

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

      await expectApiError(
        service.scheduleNextCyclePrice(
          'adm01',
          teacher.id,
          'prt000000002',
          undefined,
          undefined,
          true
        ),
        409,
        'PRICE_UNCHANGED'
      );
      expect(teacherPriceScheduleMapper.cancelPending).not.toHaveBeenCalled();
      expect(teacherPriceScheduleMapper.createPending).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('rejects next-cycle scheduling after the week-4 Monday 08:30 UTC+8 cutoff with details', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ currentPriceTierId: 'prt000000001' })
      );
      priceTierMapper.findById.mockResolvedValue(
        buildPriceTierRecord({ id: 'prt000000002', points: 24 })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(null);
      const timeslotMapper = {
        listFixedLessonParentAccountIdsByTeacher: jest.fn(),
      } as unknown as jest.Mocked<TimeslotMapper>;
      const m4NotificationPort = {
        isReady: jest.fn().mockReturnValue(true),
        enqueueInTx: jest.fn(),
        flushPostCommit: jest.fn(),
      } as unknown as jest.Mocked<M4NotificationPort>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        timeslotMapper,
        m4NotificationPort,
        // 2026-12-21T00:30:00Z = week-4 Monday 08:30:00 UTC+8 for anchor 2026-11-30
        now: () => Date.UTC(2026, 11, 21, 0, 30, 0),
      });

      const err = await expectApiError(
        service.scheduleNextCyclePrice('adm01', 'tp0000000001', 'prt000000002'),
        409,
        'PRICE_SCHEDULE_CUTOFF_PASSED'
      );
      expect((err as ApiError & { details?: unknown }).details).toEqual({
        cutoffAt: '2026-12-21T00:30:00.000Z',
        nextCycleStartDate: '2026-12-28',
      });
      expect(teacherPriceScheduleMapper.cancelPending).not.toHaveBeenCalled();
      expect(teacherPriceScheduleMapper.createPending).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(m4NotificationPort.enqueueInTx).not.toHaveBeenCalled();
      expect(m4NotificationPort.flushPostCommit).not.toHaveBeenCalled();
      expect(timeslotMapper.listFixedLessonParentAccountIdsByTeacher).not.toHaveBeenCalled();
    });

    it('manually cancels a pending schedule with CANCELLED_MANUAL and audits without notifications', async () => {
      const pending: TeacherPriceScheduleRecord = {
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
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(pending);
      teacherPriceScheduleMapper.cancelPending.mockResolvedValueOnce({
        ...pending,
        status: 'CANCELLED_MANUAL',
        cancelledBy: 'adm01',
      });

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

      const cancelled = await service.cancelScheduledPrice(
        'adm01',
        'tp0000000001',
        'No longer needed',
        'trace-cancel'
      );

      expect(cancelled.status).toBe('CANCELLED_MANUAL');
      expect(teacherPriceScheduleMapper.cancelPending).toHaveBeenCalledWith(
        'tp0000000001',
        'CANCELLED_MANUAL',
        'adm01',
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TEACHER_PRICE_SCHEDULE_CANCELLED',
          targetType: 'teacher_price_schedule',
          targetId: 'tps000000001',
          afterState: { status: 'CANCELLED_MANUAL', reason: 'No longer needed' },
          traceId: 'trace-cancel',
        }),
        mockClient
      );
    });

    it('returns 404 NO_PENDING_PRICE_SCHEDULE when cancelling without a pending schedule', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(null);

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
        service.cancelScheduledPrice('adm01', 'tp0000000001'),
        404,
        'NO_PENDING_PRICE_SCHEDULE'
      );
      expect(teacherPriceScheduleMapper.cancelPending).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('rejects cancelling a schedule for a resigned teacher with 409 TEACHER_RESIGNED', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNED' })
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

      await expectApiError(
        service.cancelScheduledPrice('adm01', 'tp0000000001'),
        409,
        'TEACHER_RESIGNED'
      );
      expect(teacherPriceScheduleMapper.cancelPending).not.toHaveBeenCalled();
    });

    it('notifies fixed-lesson parents on scheduled price change and flushes once post-commit', async () => {
      const teacher = buildTeacherRecord({ currentPriceTierId: 'prt000000001' });
      const createdSchedule: TeacherPriceScheduleRecord = {
        id: 'tps000000001',
        teacherProfileId: teacher.id,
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
      const mockDispatchHandle = {
        notificationIds: ['ntf1', 'ntf2'],
        recipientAccountIds: ['accParent001', 'accParent002'],
        emailPayloads: [],
        flushed: false,
      };
      const timeslotMapper = {
        listFixedLessonParentAccountIdsByTeacher: jest
          .fn()
          .mockResolvedValue(['accParent001', 'accParent002', 'adm01', 'accParent001']),
      } as unknown as jest.Mocked<TimeslotMapper>;
      const m4NotificationPort = {
        isReady: jest.fn().mockReturnValue(true),
        enqueueInTx: jest.fn().mockResolvedValue(mockDispatchHandle),
        flushPostCommit: jest.fn().mockResolvedValue(undefined),
      } as unknown as jest.Mocked<M4NotificationPort>;

      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      priceTierMapper.findById.mockResolvedValue(
        buildPriceTierRecord({ id: 'prt000000002', points: 24 })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValueOnce(null);
      teacherPriceScheduleMapper.createPending.mockResolvedValueOnce(createdSchedule);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        timeslotMapper,
        m4NotificationPort,
        now: () => Date.UTC(2026, 11, 5, 4, 0, 0),
      });

      await service.scheduleNextCyclePrice('adm01', teacher.id, 'prt000000002');

      expect(timeslotMapper.listFixedLessonParentAccountIdsByTeacher).toHaveBeenCalledWith(
        teacher.id,
        '2026-11-30',
        '2026-12-28',
        mockClient
      );
      expect(m4NotificationPort.enqueueInTx).toHaveBeenCalledTimes(1);
      const items = m4NotificationPort.enqueueInTx.mock.calls[0][1];
      expect(items).toHaveLength(2);
      expect(items).toEqual(
        expect.arrayContaining(
          ['accParent001', 'accParent002'].map((accountId) =>
            expect.objectContaining({
              recipientAccountId: accountId,
              businessView: 'PARENT',
              controlledTag: 'RENEWAL_REMINDER',
              cardSurface: 'NEUTRAL',
              sendEmail: false,
              targetEntityType: 'TEACHER_PROFILE',
              targetEntityId: teacher.id,
              dedupKey: `TEACHER_PRICE_SCHEDULED:${teacher.id}:${createdSchedule.id}`,
            })
          )
        )
      );
      for (const item of items) {
        expect(item.bodyEn).toContain('24');
        expect(item.bodyEn).toContain('2026-12-28');
        expect(item.bodyEn).toContain('new rate');
        expect(item.bodyZh).toContain('24');
        expect(item.titleZh).not.toBe(item.titleEn);
      }
      expect(m4NotificationPort.flushPostCommit).toHaveBeenCalledTimes(1);
      expect(m4NotificationPort.flushPostCommit).toHaveBeenCalledWith(mockDispatchHandle);
    });

    it('notifies fixed-lesson parents on immediate price change and flushes once post-commit', async () => {
      const teacher = buildTeacherRecord({ currentPriceTierId: 'prt000000001' });
      const updated = buildTeacherRecord({
        currentPriceTierId: 'prt000000002',
        updatedAt: new Date('2026-12-14T05:00:00.000Z'),
      });
      const mockDispatchHandle = {
        notificationIds: ['ntf1'],
        recipientAccountIds: ['accParent001'],
        emailPayloads: [],
        flushed: false,
      };
      const timeslotMapper = {
        listFixedLessonParentAccountIdsByTeacher: jest
          .fn()
          .mockResolvedValue(['accParent001', 'adm01']),
      } as unknown as jest.Mocked<TimeslotMapper>;
      const m4NotificationPort = {
        isReady: jest.fn().mockReturnValue(true),
        enqueueInTx: jest.fn().mockResolvedValue(mockDispatchHandle),
        flushPostCommit: jest.fn().mockResolvedValue(undefined),
      } as unknown as jest.Mocked<M4NotificationPort>;

      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(teacher);
      priceTierMapper.findById.mockResolvedValue(
        buildPriceTierRecord({ id: 'prt000000002', points: 24 })
      );
      teacherPriceScheduleMapper.cancelPending.mockResolvedValueOnce(null);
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
        timeslotMapper,
        m4NotificationPort,
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      await service.updateImmediatePrice('adm01', teacher.id, 'prt000000002');

      expect(timeslotMapper.listFixedLessonParentAccountIdsByTeacher).toHaveBeenCalledWith(
        teacher.id,
        '2026-11-30',
        '2026-12-28',
        mockClient
      );
      expect(m4NotificationPort.enqueueInTx).toHaveBeenCalledTimes(1);
      const items = m4NotificationPort.enqueueInTx.mock.calls[0][1];
      expect(items).toHaveLength(1);
      expect(items[0]).toEqual(
        expect.objectContaining({
          recipientAccountId: 'accParent001',
          businessView: 'PARENT',
          controlledTag: 'RENEWAL_REMINDER',
          cardSurface: 'NEUTRAL',
          sendEmail: false,
          targetEntityType: 'TEACHER_PROFILE',
          targetEntityId: teacher.id,
          dedupKey: `TEACHER_PRICE_IMMEDIATE:${teacher.id}:${updated.updatedAt.getTime()}`,
        })
      );
      expect(items[0].bodyEn).toContain('24');
      expect(items[0].bodyEn).toContain('2026-12-14');
      expect(items[0].bodyEn).toContain('upcoming renewal bills');
      expect(items[0].bodyZh).toContain('24');
      expect(items[0].titleZh).not.toBe(items[0].titleEn);
      expect(m4NotificationPort.flushPostCommit).toHaveBeenCalledTimes(1);
      expect(m4NotificationPort.flushPostCommit).toHaveBeenCalledWith(mockDispatchHandle);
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
        monitorProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      const createdSix = await service.createTeacher('adm01', {
        accountId: 'accGallery06',
        displayName: 'Gallery Six',
        galleryPhotos: sixPhotos,
      });
      expect(createdSix.galleryPhotos).toHaveLength(6);
      expect(monitorProfileMapper.findPlatformDirect).toHaveBeenCalledWith(mockClient);
      expect(teacherProfileMapper.create).toHaveBeenCalledWith(
        expect.objectContaining({ monitorProfileId: 'monPlat00001' }),
        mockClient
      );

      const updatedZero = await service.updateProfile('adm01', 'tp0000000001', {
        galleryPhotos: [],
      });
      expect(updatedZero.galleryPhotos).toHaveLength(0);

      await expectApiError(
        service.createTeacher('adm01', {
          accountId: 'accGallery7',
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

    it('defaults omitted monitorProfileId to platform direct, fails 500 when missing, and rejects null', async () => {
      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        monitorProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      teacherProfileMapper.findByAccountId.mockResolvedValue(null);
      teacherProfileMapper.create.mockResolvedValue(
        buildTeacherRecord({ id: 'tpPlat000001', monitorProfileId: 'monPlat00001' })
      );

      const created = await service.createTeacher('adm01', {
        accountId: 'accNewTch001',
        displayName: 'Default Monitor Teacher',
      });
      expect(created.monitorProfileId).toBe('monPlat00001');
      expect(monitorProfileMapper.findPlatformDirect).toHaveBeenCalledWith(mockClient);

      monitorProfileMapper.findPlatformDirect.mockResolvedValueOnce(null);
      await expectApiError(
        service.createTeacher('adm01', {
          accountId: 'accNewTch002',
          displayName: 'Missing Platform Direct',
        }),
        500,
        'PLATFORM_DIRECT_MONITOR_MISSING'
      );

      await expectApiError(
        service.createTeacher('adm01', {
          accountId: 'accNewTch003',
          displayName: 'Null Monitor',
          monitorProfileId: null,
        }),
        400,
        'VALIDATION_FAILED'
      );

      monitorProfileMapper.findById.mockResolvedValueOnce(null);
      await expectApiError(
        service.createTeacher('adm01', {
          accountId: 'accNewTch004',
          displayName: 'Unknown Monitor',
          monitorProfileId: 'monMissing01',
        }),
        404,
        'MONITOR_NOT_FOUND'
      );

      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'monFrozen001', status: 'HANDOVER_FROZEN' })
      );
      await expectApiError(
        service.createTeacher('adm01', {
          accountId: 'accNewTch005',
          displayName: 'Frozen Monitor',
          monitorProfileId: 'monFrozen001',
        }),
        409,
        'MONITOR_NOT_ACTIVE'
      );
    });

    it('updateProfile rejects monitorProfileId null and non-ACTIVE or missing target monitors', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ monitorProfileId: 'mp0000000002' })
      );

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        monitorProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
      });

      await expectApiError(
        service.updateProfile('adm01', 'tp0000000001', {
          monitorProfileId: null,
        }),
        400,
        'VALIDATION_FAILED'
      );

      monitorProfileMapper.findById.mockResolvedValueOnce(null);
      await expectApiError(
        service.updateProfile('adm01', 'tp0000000001', {
          monitorProfileId: 'monMissing01',
        }),
        404,
        'MONITOR_NOT_FOUND'
      );

      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'monFrozen001', status: 'HANDOVER_FROZEN' })
      );
      await expectApiError(
        service.updateProfile('adm01', 'tp0000000001', {
          monitorProfileId: 'monFrozen001',
        }),
        409,
        'MONITOR_NOT_ACTIVE'
      );

      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'monResigned1', status: 'RESIGNED' })
      );
      await expectApiError(
        service.updateProfile('adm01', 'tp0000000001', {
          monitorProfileId: 'monResigned1',
        }),
        409,
        'MONITOR_NOT_ACTIVE'
      );

      monitorProfileMapper.findById.mockResolvedValueOnce(
        buildMonitorRecord({ id: 'mp0000000002', status: 'ACTIVE' })
      );
      const updated = await service.updateProfile('adm01', 'tp0000000001', {
        monitorProfileId: 'mp0000000002',
      });
      expect(updated.monitorProfileId).toBe('mp0000000002');
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        'tp0000000001',
        { monitorProfileId: 'mp0000000002' },
        mockClient
      );

      monitorProfileMapper.findById.mockClear();
      teacherProfileMapper.update.mockClear();
      teacherProfileMapper.update.mockResolvedValueOnce(
        buildTeacherRecord({ displayName: 'Renamed Teacher' })
      );
      await service.updateProfile('adm01', 'tp0000000001', {
        monitorProfileId: 'mp0000000001',
        displayName: 'Renamed Teacher',
      });
      expect(monitorProfileMapper.findById).not.toHaveBeenCalled();
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        'tp0000000001',
        { displayName: 'Renamed Teacher' },
        mockClient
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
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
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      const res = await service.scheduleResignation('adm01', 'tp0000000001', {
        resignationDate: '2026-12-31',
        reason: 'Relocating',
      });
      expect(res.status).toBe('RESIGNING');
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        'tp0000000001',
        expect.objectContaining({
          status: 'RESIGNING',
          resignationDate: '2026-12-31',
        }),
        mockClient
      );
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
          triggerSource: 'TEACHER_RESIGNATION_SCHEDULED',
        }),
        mockClient
      );
    });

    it('scheduleResignation with D = today transitions to RESIGNED immediately and invalidates the account once', async () => {
      const nowMs = Date.UTC(2026, 11, 14, 4, 0, 0);
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({
          status: 'RESIGNED',
          resignationDate: '2026-12-14',
          resignationSetBy: 'adm01',
          resignationSetAt: new Date(nowMs),
          resignedAt: new Date(nowMs),
        })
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
        staffRoleInvalidationPort: invalidationPort,
        now: () => nowMs,
      });

      const res = await service.scheduleResignation('adm01', 'tp0000000001', {
        resignationDate: '2026-12-14',
        reason: 'Immediate departure',
      });

      expect(res.status).toBe('RESIGNED');
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        'tp0000000001',
        expect.objectContaining({
          status: 'RESIGNED',
          resignedAt: new Date(nowMs),
          resignationDate: '2026-12-14',
          resignationSetBy: 'adm01',
          resignationSetAt: new Date(nowMs),
        }),
        mockClient
      );
      expect(teacherPriceScheduleMapper.cancelPending).toHaveBeenCalledWith(
        'tp0000000001',
        'CANCELLED_BY_RESIGN',
        'adm01',
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER',
          fromStatus: 'ACTIVE',
          toStatus: 'RESIGNED',
          triggerSource: 'TEACHER_RESIGNATION_IMMEDIATE',
          reason: 'Immediate departure',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TEACHER_RESIGNATION_IMMEDIATE',
          afterState: expect.objectContaining({
            status: 'RESIGNED',
            resignationDate: '2026-12-14',
            resignedBy: 'adm01',
          }),
        }),
        mockClient
      );
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledTimes(1);
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accTeacher01']);
    });

    it('still returns RESIGNED when the post-commit role invalidation adapter fails', async () => {
      const nowMs = Date.UTC(2026, 11, 14, 4, 0, 0);
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockRejectedValue(new Error('auth adapter unavailable')),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNED', resignationDate: '2026-12-14' })
      );
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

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
        now: () => nowMs,
      });

      await expect(
        service.scheduleResignation('adm01', 'tp0000000001', {
          resignationDate: '2026-12-14',
        })
      ).resolves.toEqual(expect.objectContaining({ status: 'RESIGNED' }));
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'STAFF_ROLE_INVALIDATION_FAILED' })
      );
      warnSpy.mockRestore();
    });

    it('rejects a resignation date before today with 400 INVALID_RESIGNATION_DATE', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      const error = await expectApiError(
        service.scheduleResignation('adm01', 'tp0000000001', {
          resignationDate: '2026-12-13',
        }),
        400,
        'INVALID_RESIGNATION_DATE'
      );
      expect(error.details).toEqual({
        resignationDate: '2026-12-13',
        minDate: '2026-12-14',
        maxDate: '2027-02-12',
      });
      expect(teacherProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
    });

    it('rejects a resignation date beyond 60 days with 400 INVALID_RESIGNATION_DATE', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      const error = await expectApiError(
        service.scheduleResignation('adm01', 'tp0000000001', {
          resignationDate: '2027-02-13',
        }),
        400,
        'INVALID_RESIGNATION_DATE'
      );
      expect(error.details).toEqual({
        resignationDate: '2027-02-13',
        minDate: '2026-12-14',
        maxDate: '2027-02-12',
      });
      expect(teacherProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
    });

    it('rejects an impossible calendar date with 400 INVALID_RESIGNATION_DATE', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      const error = await expectApiError(
        service.scheduleResignation('adm01', 'tp0000000001', {
          resignationDate: '2026-12-32',
        }),
        400,
        'INVALID_RESIGNATION_DATE'
      );
      expect(error.details).toEqual({
        resignationDate: '2026-12-32',
        minDate: '2026-12-14',
        maxDate: '2027-02-12',
      });
      expect(teacherProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
    });

    it('accepts the inclusive 60-day maximum boundary', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNING', resignationDate: '2027-02-12' })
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      const res = await service.scheduleResignation('adm01', 'tp0000000001', {
        resignationDate: '2027-02-12',
      });
      expect(res.status).toBe('RESIGNING');
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        'tp0000000001',
        expect.objectContaining({ resignationDate: '2027-02-12' }),
        mockClient
      );
    });

    it('truncates the status-log reason to 200 chars while keeping the full reason in the audit log', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      const longReason = 'r'.repeat(300);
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      await service.scheduleResignation('adm01', 'tp0000000001', {
        resignationDate: '2026-12-31',
        reason: longReason,
      });

      const statusLogCall = staffStatusLogMapper.append.mock.calls[0][0] as {
        reason: string | null;
      };
      expect(statusLogCall.reason).toHaveLength(200);
      expect(statusLogCall.reason).toBe(longReason.slice(0, 200));

      const auditCall = auditLogMapper.append.mock.calls[0][0] as {
        afterState: { reason?: string };
      };
      expect(auditCall.afterState.reason).toHaveLength(300);
      expect(auditCall.afterState.reason).toBe(longReason);
    });

    it('rescheduleResignation re-runs the guard with the new date and completes immediately when D = today', async () => {
      const nowMs = Date.UTC(2026, 11, 14, 4, 0, 0);
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNING', resignationDate: '2026-12-20' })
      );
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({
          status: 'RESIGNED',
          resignationDate: '2026-12-14',
          resignedAt: new Date(nowMs),
        })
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
        staffRoleInvalidationPort: invalidationPort,
        now: () => nowMs,
      });

      const res = await service.rescheduleResignation('adm01', 'tp0000000001', {
        resignationDate: '2026-12-14',
        reason: 'Move up',
      });

      expect(res.status).toBe('RESIGNED');
      expect(guardPort.hasBlockingAssetsForTeacherResign).toHaveBeenCalledWith(
        'tp0000000001',
        mockClient,
        '2026-12-14'
      );
      expect(teacherPriceScheduleMapper.cancelPending).toHaveBeenCalledWith(
        'tp0000000001',
        'CANCELLED_BY_RESIGN',
        'adm01',
        mockClient
      );
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        'tp0000000001',
        expect.objectContaining({
          status: 'RESIGNED',
          resignationDate: '2026-12-14',
          resignedAt: new Date(nowMs),
        }),
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          fromStatus: 'RESIGNING',
          toStatus: 'RESIGNED',
          triggerSource: 'TEACHER_RESIGNATION_RESCHEDULED',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'TEACHER_RESIGNATION_RESCHEDULED' }),
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledTimes(1);
      expect(auditLogMapper.append).toHaveBeenCalledTimes(1);
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledTimes(1);
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accTeacher01']);
    });

    it('rescheduleResignation with a future date keeps RESIGNING and updates the scheduled date', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNING', resignationDate: '2026-12-20' })
      );
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNING', resignationDate: '2026-12-30' })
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      await service.rescheduleResignation('adm01', 'tp0000000001', {
        resignationDate: '2026-12-30',
      });

      expect(teacherPriceScheduleMapper.cancelPending).toHaveBeenCalledWith(
        'tp0000000001',
        'CANCELLED_BY_RESIGN',
        'adm01',
        mockClient
      );
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        'tp0000000001',
        expect.objectContaining({
          status: 'RESIGNING',
          resignationDate: '2026-12-30',
          resignationSetBy: 'adm01',
        }),
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          fromStatus: 'RESIGNING',
          toStatus: 'RESIGNING',
          triggerSource: 'TEACHER_RESIGNATION_RESCHEDULED',
        }),
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledTimes(1);
      expect(auditLogMapper.append).toHaveBeenCalledTimes(1);
    });

    it('rescheduleResignation blocks with 409 TEACHER_HAS_BLOCKING_ASSETS and writes nothing', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(true),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNING', resignationDate: '2026-12-20' })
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
        staffRoleInvalidationPort: invalidationPort,
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      await expectApiError(
        service.rescheduleResignation('adm01', 'tp0000000001', {
          resignationDate: '2026-12-14',
        }),
        409,
        'TEACHER_HAS_BLOCKING_ASSETS'
      );
      expect(guardPort.hasBlockingAssetsForTeacherResign).toHaveBeenCalledWith(
        'tp0000000001',
        mockClient,
        '2026-12-14'
      );
      expect(teacherPriceScheduleMapper.cancelPending).not.toHaveBeenCalled();
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(invalidationPort.invalidateAccounts).not.toHaveBeenCalled();
    });

    it('rescheduleResignation rejects a non-RESIGNING teacher with 409 TEACHER_NOT_RESIGNING', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());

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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      await expectApiError(
        service.rescheduleResignation('adm01', 'tp0000000001', {
          resignationDate: '2026-12-20',
        }),
        409,
        'TEACHER_NOT_RESIGNING'
      );
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
      expect(invalidationPort.invalidateAccounts).not.toHaveBeenCalled();
    });

    it('rescheduleResignation rejects a RESIGNED teacher with 409 TEACHER_ALREADY_RESIGNED', async () => {
      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNED', resignedAt: new Date() })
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
        staffRoleInvalidationPort: invalidationPort,
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      await expectApiError(
        service.rescheduleResignation('adm01', 'tp0000000001', {
          resignationDate: '2026-12-20',
        }),
        409,
        'TEACHER_ALREADY_RESIGNED'
      );
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
      expect(invalidationPort.invalidateAccounts).not.toHaveBeenCalled();
    });

    it('cancelResignation restores ACTIVE, clears the scheduled date, and logs the cancellation', async () => {
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({
          status: 'RESIGNING',
          resignationDate: '2026-12-20',
          resignationSetBy: 'adm01',
          resignationSetAt: new Date('2026-12-10T00:00:00Z'),
        })
      );
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({
          status: 'ACTIVE',
          resignationDate: null,
          resignationSetBy: null,
          resignationSetAt: null,
        })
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
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      const res = await service.cancelResignation(
        'adm01',
        'tp0000000001',
        'Teacher changed plans'
      );

      expect(res.status).toBe('ACTIVE');
      expect(teacherProfileMapper.update).toHaveBeenCalledWith(
        'tp0000000001',
        {
          status: 'ACTIVE',
          resignationDate: null,
          resignationSetBy: null,
          resignationSetAt: null,
        },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          fromStatus: 'RESIGNING',
          toStatus: 'ACTIVE',
          triggerSource: 'TEACHER_RESIGNATION_CANCELLED',
          reason: 'Teacher changed plans',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TEACHER_RESIGNATION_CANCELLED',
          afterState: expect.objectContaining({
            status: 'ACTIVE',
            resignationDate: null,
            reason: 'Teacher changed plans',
          }),
        }),
        mockClient
      );
    });

    it('cancelResignation rejects a non-RESIGNING teacher with 409 TEACHER_NOT_RESIGNING', async () => {
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(buildTeacherRecord());

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        priceTierMapper,
        teacherPriceScheduleMapper,
        teacherWeeklyTemplateMapper,
        staffStatusLogMapper,
        auditLogMapper,
        systemConfigService,
        staffRoleInvalidationPort: invalidationPort,
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      await expectApiError(
        service.cancelResignation('adm01', 'tp0000000001'),
        409,
        'TEACHER_NOT_RESIGNING'
      );
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
      expect(invalidationPort.invalidateAccounts).not.toHaveBeenCalled();
    });

    it('cancelResignation rejects a RESIGNED teacher with 409 TEACHER_NOT_RESIGNING', async () => {
      const invalidationPort: StaffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildTeacherRecord({ status: 'RESIGNED', resignedAt: new Date() })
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
        staffRoleInvalidationPort: invalidationPort,
        now: () => Date.UTC(2026, 11, 14, 4, 0, 0),
      });

      await expectApiError(
        service.cancelResignation('adm01', 'tp0000000001'),
        409,
        'TEACHER_NOT_RESIGNING'
      );
      expect(teacherProfileMapper.update).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(invalidationPort.invalidateAccounts).not.toHaveBeenCalled();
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
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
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

    it('runDailyResignationAndPriceBatch cancels a PENDING price schedule when RESIGNING -> RESIGNED', async () => {
      teacherPriceScheduleMapper.findDuePendingSchedules.mockResolvedValue([]);

      const pendingSchedule: TeacherPriceScheduleRecord = {
        id: 'tps000000002',
        teacherProfileId: 'tp0000000002',
        fromPriceTierId: 'prt000000001',
        toPriceTierId: 'prt000000002',
        effectiveDate: '2027-01-04',
        status: 'PENDING',
        createdBy: 'adm01',
        appliedAt: null,
        cancelledAt: null,
        cancelledBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      };
      let pendingStatus: string = pendingSchedule.status;
      teacherPriceScheduleMapper.cancelPending.mockImplementation(
        async (teacherId: string, cancelStatus: string, cancelledBy: string | null) => {
          if (teacherId !== pendingSchedule.teacherProfileId || pendingStatus !== 'PENDING') {
            return null;
          }
          pendingStatus = cancelStatus;
          return {
            ...pendingSchedule,
            status: cancelStatus as TeacherPriceScheduleRecord['status'],
            cancelledAt: new Date(),
            cancelledBy,
          };
        }
      );

      const resigningTeacher = buildTeacherRecord({
        id: 'tp0000000002',
        accountId: 'accTeacher02',
        status: 'RESIGNING',
        resignationDate: '2026-12-28',
      });
      teacherProfileMapper.findResigningDueByDate.mockResolvedValue([resigningTeacher]);
      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(resigningTeacher);
      teacherProfileMapper.update.mockResolvedValue(
        buildTeacherRecord({ id: 'tp0000000002', status: 'RESIGNED' })
      );

      const guardPort: StaffLifecycleGuardPort = {
        isReady: () => true,
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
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

      expect(batchResult.resignedTeachersCount).toBe(1);
      expect(teacherPriceScheduleMapper.cancelPending).toHaveBeenCalledWith(
        'tp0000000002',
        'CANCELLED_BY_RESIGN',
        'system',
        mockClient
      );
      expect(pendingStatus).toBe('CANCELLED_BY_RESIGN');
      expect(pendingStatus).not.toBe('PENDING');
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER',
          entityId: 'tp0000000002',
          fromStatus: 'RESIGNING',
          toStatus: 'RESIGNED',
          triggerSource: 'DAILY_RESIGNATION_BATCH',
          actorAccountId: 'system',
          metadata: {
            targetDate: '2026-12-28',
            cancelledPriceScheduleId: 'tps000000002',
            cancelledPriceScheduleStatus: 'CANCELLED_BY_RESIGN',
          },
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'TEACHER_RESIGNATION_COMPLETED',
          targetType: 'teacher_profile',
          targetId: 'tp0000000002',
          afterState: {
            status: 'RESIGNED',
            targetDate: '2026-12-28',
            cancelledPriceScheduleId: 'tps000000002',
            cancelledPriceScheduleStatus: 'CANCELLED_BY_RESIGN',
          },
        }),
        mockClient
      );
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
        buildTeacherDetailsRecord({ id: 'tpC', accountId: 'accMissing' }),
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
      expect(accountLookupPort.findByIds).toHaveBeenCalledWith(['accA', 'accB', 'accMissing']);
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

    it('listAdminTeachers defaults emailPlaintext to null for every item while keeping emailMasked', async () => {
      teacherProfileMapper.findAllWithDetails.mockResolvedValue([
        buildTeacherDetailsRecord({ id: 'tpA', accountId: 'accA' }),
        buildTeacherDetailsRecord({ id: 'tpB', accountId: 'accB' }),
        buildTeacherDetailsRecord({ id: 'tpC', accountId: 'accMissing' }),
      ]);
      const accountLookupPort = buildAccountLookupPort([
        buildAuthSummary('accA', 'Alice@Example.com'),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        accountLookupPort,
      });

      const list = await service.listAdminTeachers();

      expect(list.map((item) => item.emailPlaintext)).toEqual([null, null, null]);
      expect(list.map((item) => item.emailMasked)).toEqual(['Al***@Example.com', null, null]);
    });

    it('listAdminTeachers returns original-case plaintext emails when includePlaintextEmail is true', async () => {
      teacherProfileMapper.findAllWithDetails.mockResolvedValue([
        buildTeacherDetailsRecord({ id: 'tpA', accountId: 'accA' }),
        buildTeacherDetailsRecord({ id: 'tpB', accountId: 'accMissing' }),
        buildTeacherDetailsRecord({ id: 'tpC', accountId: 'accBlank' }),
        buildTeacherDetailsRecord({ id: 'tpD', accountId: 'accMissing2' }),
      ]);
      const accountLookupPort = buildAccountLookupPort([
        buildAuthSummary('accA', 'Alice@Example.com'),
        buildAuthSummary('accBlank', '   '),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        accountLookupPort,
      });

      const list = await service.listAdminTeachers({ includePlaintextEmail: true });

      expect(list.map((item) => item.emailPlaintext)).toEqual([
        'Alice@Example.com',
        null,
        null,
        null,
      ]);
      expect(list.map((item) => item.emailMasked)).toEqual([
        'Al***@Example.com',
        null,
        '***',
        null,
      ]);
      expect(accountLookupPort.findByIds).toHaveBeenCalledTimes(1);
      expect(accountLookupPort.findByIds).toHaveBeenCalledWith(['accA', 'accMissing', 'accBlank', 'accMissing2']);
    });

    it('listAdminTeachers degrades emailPlaintext to null when the batch lookup fails', async () => {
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

      const list = await service.listAdminTeachers({ includePlaintextEmail: true });

      expect(list[0].emailMasked).toBeNull();
      expect(list[0].emailPlaintext).toBeNull();
    });

    it('listAdminTeachers degrades emailPlaintext to null when the account lookup port is absent', async () => {
      teacherProfileMapper.findAllWithDetails.mockResolvedValue([
        buildTeacherDetailsRecord({ id: 'tpA', accountId: 'accA' }),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
      });

      const list = await service.listAdminTeachers({ includePlaintextEmail: true });

      expect(list[0].emailMasked).toBeNull();
      expect(list[0].emailPlaintext).toBeNull();
    });

    it('listMonitorTeachers never exposes an emailPlaintext key', async () => {
      teacherProfileMapper.findByMonitorProfileId.mockResolvedValue([
        buildTeacherRecord({
          id: 'tpC',
          accountId: 'accC',
          monitorProfileId: 'mp0000000001',
          createdAt: new Date('2026-12-01T00:00:00Z'),
        }),
      ]);
      const accountLookupPort = buildAccountLookupPort([
        buildAuthSummary('accC', 'Carol@Example.com'),
      ]);

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        accountLookupPort,
      });

      const list = await service.listMonitorTeachers('mp0000000001');

      expect(list[0].emailMasked).toBe('Ca***@Example.com');
      expect('emailPlaintext' in list[0]).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(list[0], 'emailPlaintext')).toBe(false);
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
        buildTeacherDetailsRecord({ id: 'tpA', accountId: 'accA' }),
        buildTeacherDetailsRecord({ id: 'tpB', accountId: 'accB' }),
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
        toPriceTierIcon: '🍭',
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
      expect(selfProfile.currentPriceTierId).toBeNull();
      expect(selfProfile.priceTierPoints).toBeNull();
      expect(selfProfile.priceTierIcon).toBeNull();
      expect(selfProfile.priceTierLabelZh).toBeNull();
      expect(selfProfile.priceTierLabelEn).toBeNull();
      expect(selfProfile.pendingPriceSchedule).toEqual({
        id: 'tps000000001',
        toPriceTierId: 'prt000000002',
        toPriceTierPoints: null,
        toPriceTierIcon: null,
        toPriceTierLabelZh: null,
        toPriceTierLabelEn: null,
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
    // M0A/M1B INACTIVE activation, deletion & operation guards
    // -----------------------------------------------------------------------
    it('activateInactiveTeacher validates all 7 requirements and activates INACTIVE teacher', async () => {
      const monitorProfileMapper = {
        findById: jest.fn(),
        findByAccountId: jest.fn(),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      const accountLookupPort = {
        findByEmail: jest.fn(),
        findByIds: jest.fn(),
        deactivateAccountAndRevokeSessions: jest.fn(),
      } as unknown as jest.Mocked<AuthAccountPort>;
      const staffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        monitorProfileMapper,
        priceTierMapper,
        staffStatusLogMapper,
        auditLogMapper,
        accountLookupPort,
        staffRoleInvalidationPort,
      });

      const incompleteTeacher = buildTeacherRecord({
        id: 'tpInact00001',
        accountId: 'accTeach0001',
        status: 'INACTIVE',
        monitorProfileId: 'mp0000000001',
        currentPriceTierId: null,
        introZh: '',
        introEn: '',
        photoKey: null,
        galleryPhotos: [],
      });
      monitorProfileMapper.findById.mockResolvedValue(
        buildMonitorRecord({ id: 'mp0000000001', status: 'ACTIVE' })
      );
      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(incompleteTeacher);
      accountLookupPort.findByIds.mockResolvedValueOnce(
        new Map([
          [
            'accTeach0001',
            {
              id: 'accTeach0001',
              email: 't@example.com',
              nickname: 'Teacher',
              emailConfirmedAt: new Date(),
              bannedUntil: null,
              lockedUntil: null,
              deletedAt: null,
              accountStatus: 'BANNED',
            },
          ],
        ])
      );

      try {
        await service.activateInactiveTeacher(
          { accountId: 'accMonitor01', role: 'monitor', monitorProfileId: 'mp0000000001' },
          'tpInact00001'
        );
        throw new Error('Expected TEACHER_ACTIVATION_REQUIREMENTS_UNMET');
      } catch (err: unknown) {
        expect((err as ApiError).statusCode).toBe(400);
        expect((err as ApiError).errorCode).toBe('TEACHER_ACTIVATION_REQUIREMENTS_UNMET');
        const details = (err as ApiError).details as { missingFields: string[] };
        expect(details.missingFields).toEqual(
          expect.arrayContaining([
            'currentPriceTierId',
            'introZh',
            'introEn',
            'photoKey',
            'galleryPhotos',
            'accountStatus',
          ])
        );
      }

      const readyTeacher = buildTeacherRecord({
        id: 'tpInact00002',
        accountId: 'accTeach0002',
        status: 'INACTIVE',
        displayName: 'Ready Teacher',
        monitorProfileId: 'mp0000000001',
        currentPriceTierId: 'prt000000001',
        introZh: 'Chinese intro',
        introEn: 'English intro',
        photoKey: 'teachers/photo.webp',
        galleryPhotos: [{ key: 'teachers/gallery1.webp', sortOrder: 0 }],
      });
      const activeTeacher = { ...readyTeacher, status: 'ACTIVE' as const };
      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(readyTeacher);
      priceTierMapper.findById.mockResolvedValueOnce(
        buildPriceTierRecord({ id: 'prt000000001', status: 'ACTIVE' })
      );
      accountLookupPort.findByIds.mockResolvedValueOnce(
        new Map([
          [
            'accTeach0002',
            {
              id: 'accTeach0002',
              email: 't2@example.com',
              nickname: 'Ready Teacher',
              emailConfirmedAt: new Date(),
              bannedUntil: null,
              lockedUntil: null,
              deletedAt: null,
              accountStatus: 'ACTIVE',
            },
          ],
        ])
      );
      teacherProfileMapper.activateFromInactive.mockResolvedValueOnce(activeTeacher);

      const activated = await service.activateInactiveTeacher(
        { accountId: 'accMonitor01', role: 'monitor', monitorProfileId: 'mp0000000001' },
        'tpInact00002',
        'trace-activate'
      );

      expect(activated.status).toBe('ACTIVE');
      expect(teacherProfileMapper.activateFromInactive).toHaveBeenCalledWith(
        'tpInact00002',
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER',
          entityId: 'tpInact00002',
          fromStatus: 'INACTIVE',
          toStatus: 'ACTIVE',
          triggerSource: 'STAFF_ACTIVATE_INACTIVE',
        }),
        mockClient
      );
      expect(staffRoleInvalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accTeach0002']);
    });

    it('deleteInactiveTeacher blocks when records exist and soft-deletes when clean', async () => {
      const monitorProfileMapper = {
        findById: jest.fn().mockResolvedValue(buildMonitorRecord({ id: 'mp0000000001', status: 'ACTIVE' })),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      const staffLifecycleGuardPort = {
        isReady: jest.fn().mockReturnValue(true),
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn(),
      };
      const staffRoleInvalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        monitorProfileMapper,
        staffStatusLogMapper,
        auditLogMapper,
        staffLifecycleGuardPort,
        staffRoleInvalidationPort,
      });

      const inactiveTeacher = buildTeacherRecord({
        id: 'tpInactDel01',
        accountId: 'accTeachDel1',
        status: 'INACTIVE',
        monitorProfileId: 'mp0000000001',
      });

      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(inactiveTeacher);
      staffLifecycleGuardPort.hasAnyBusinessRecordsForTeacherDelete.mockResolvedValueOnce(true);

      await expectApiError(
        service.deleteInactiveTeacher(
          { accountId: 'accMonitor01', role: 'monitor', monitorProfileId: 'mp0000000001' },
          'tpInactDel01'
        ),
        409,
        'TEACHER_HAS_BUSINESS_RECORDS'
      );
      expect(teacherProfileMapper.softDeleteInactive).not.toHaveBeenCalled();

      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(inactiveTeacher);
      staffLifecycleGuardPort.hasAnyBusinessRecordsForTeacherDelete.mockResolvedValueOnce(false);
      teacherProfileMapper.softDeleteInactive.mockResolvedValueOnce(true);

      await service.deleteInactiveTeacher(
        { accountId: 'accMonitor01', role: 'monitor', monitorProfileId: 'mp0000000001' },
        'tpInactDel01',
        'trace-del'
      );

      expect(teacherProfileMapper.softDeleteInactive).toHaveBeenCalledWith(
        'tpInactDel01',
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TEACHER',
          entityId: 'tpInactDel01',
          fromStatus: 'INACTIVE',
          toStatus: 'DELETED',
          triggerSource: 'STAFF_DELETE_INACTIVE',
        }),
        mockClient
      );
      expect(staffRoleInvalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accTeachDel1']);
    });

    it('rejects price changes and resignation for INACTIVE teacher (409 TEACHER_INACTIVE_OPERATION_NOT_ALLOWED)', async () => {
      const inactiveTeacher = buildTeacherRecord({
        id: 'tpInactOp001',
        accountId: 'accTeachOp01',
        status: 'INACTIVE',
      });
      const staffLifecycleGuardPort = {
        isReady: jest.fn().mockReturnValue(true),
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      const systemConfigService = {
        getConfigValue: jest.fn().mockResolvedValue({ anchorMonday: '2026-12-07' }),
      } as unknown as jest.Mocked<SystemConfigService>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        staffLifecycleGuardPort,
        systemConfigService,
        now: () => Date.UTC(2026, 11, 10, 4, 0, 0),
      });

      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(inactiveTeacher);
      await expectApiError(
        service.updateImmediatePrice('adm01', inactiveTeacher.id, 'prt000000002'),
        409,
        'TEACHER_INACTIVE_OPERATION_NOT_ALLOWED'
      );

      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(inactiveTeacher);
      await expectApiError(
        service.scheduleNextCyclePrice('adm01', inactiveTeacher.id, 'prt000000002'),
        409,
        'TEACHER_INACTIVE_OPERATION_NOT_ALLOWED'
      );

      teacherProfileMapper.findByIdForUpdate.mockResolvedValueOnce(inactiveTeacher);
      await expectApiError(
        service.scheduleResignation('adm01', inactiveTeacher.id, {
          resignationDate: '2026-12-15',
        }),
        409,
        'TEACHER_INACTIVE_OPERATION_NOT_ALLOWED'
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
        expect(item.titleZh).not.toBe(item.titleEn);
        expect(item.bodyEn).toContain('2026-12-07');
        if (item.businessView === 'PARENT') {
          expect(item.bodyEn).toContain('SecretStudentNick');
          expect(item.bodyZh).toContain('SecretStudentNick');
        } else {
          expect(item.bodyEn).not.toContain('SecretStudentNick');
          expect(item.bodyZh).not.toContain('SecretStudentNick');
        }
        if (item.businessView === 'GROUP_MASTER') {
          expect(item.bodyEn).toContain('Phonics Group');
        }
      }
      expect(m4NotificationPort.flushPostCommit).toHaveBeenCalledWith(mockDispatchHandle);
    });
  });

  // =========================================================================
  // MonitorService
  // =========================================================================
  describe('MonitorService', () => {
    it('throws 503 GUARD_NOT_READY on resignation when FailClosed stub is active', async () => {
      const monitorProfileMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(buildMonitorRecord()),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      const service = new MonitorService({
        db: mockDb,
        monitorProfileMapper,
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

    it('listMonitors defaults emailPlaintext to null and populates it only when requested', async () => {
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
                email: 'Monitor.One@Example.com',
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

      const defaultList = await service.listMonitors();
      expect(defaultList.map((item) => item.emailPlaintext)).toEqual([null, null]);
      expect(defaultList.map((item) => item.emailMasked)).toEqual(['Mo***@Example.com', null]);

      const authorizedList = await service.listMonitors({ includePlaintextEmail: true });
      expect(authorizedList.map((item) => item.emailPlaintext)).toEqual([
        'Monitor.One@Example.com',
        null,
      ]);
      expect(authorizedList.map((item) => item.emailMasked)).toEqual([
        'Mo***@Example.com',
        null,
      ]);
      expect(accountLookupPort.findByIds).toHaveBeenCalledTimes(2);
      expect(accountLookupPort.findByIds).toHaveBeenCalledWith(['accM1', 'accM2']);
    });

    it('listMonitors degrades emailPlaintext to null on batch failure and missing port', async () => {
      const monitorProfileMapper = {
        listAll: jest
          .fn()
          .mockResolvedValue([buildMonitorRecord({ id: 'mp1', accountId: 'accM1' })]),
      } as unknown as jest.Mocked<MonitorProfileMapper>;

      const failingPort: jest.Mocked<AuthAccountPort> = {
        findByEmail: jest.fn(),
        findByIds: jest.fn().mockRejectedValue(new Error('auth-core unavailable')),
        deactivateAccountAndRevokeSessions: jest.fn(),
      };
      const failingService = new MonitorService({
        db: mockDb,
        monitorProfileMapper,
        accountLookupPort: failingPort,
      });

      const degraded = await failingService.listMonitors({ includePlaintextEmail: true });
      expect(degraded[0].emailMasked).toBeNull();
      expect(degraded[0].emailPlaintext).toBeNull();

      const missingPortService = new MonitorService({
        db: mockDb,
        monitorProfileMapper,
      });
      const noPort = await missingPortService.listMonitors({ includePlaintextEmail: true });
      expect(noPort[0].emailMasked).toBeNull();
      expect(noPort[0].emailPlaintext).toBeNull();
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
  // MonitorService resignation, self-resign ban & re-appointment (M1B closure)
  // =========================================================================
  describe('MonitorService resignation & re-appointment', () => {
    let monitorProfileMapper: jest.Mocked<MonitorProfileMapper>;
    let staffStatusLogMapper: jest.Mocked<StaffStatusLogMapper>;
    let auditLogMapper: jest.Mocked<AuditLogMapper>;
    let guardPort: jest.Mocked<StaffLifecycleGuardPort>;
    let invalidationPort: jest.Mocked<StaffRoleInvalidationPort>;

    beforeEach(() => {
      monitorProfileMapper = {
        findByIdForUpdate: jest.fn(),
        findByAccountId: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;
      auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;
      guardPort = {
        isReady: jest.fn().mockReturnValue(true),
        hasBlockingAssetsForTeacherResign: jest.fn().mockResolvedValue(false),
        hasBlockingAssetsForMonitorResign: jest.fn().mockResolvedValue(false),
        hasAnyBusinessRecordsForTeacherDelete: jest.fn().mockResolvedValue(false),
      };
      invalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
    });

    function buildService(
      staffLifecycleGuardPort: StaffLifecycleGuardPort = guardPort
    ): MonitorService {
      return new MonitorService({
        db: mockDb,
        monitorProfileMapper,
        staffStatusLogMapper,
        auditLogMapper,
        staffLifecycleGuardPort,
        staffRoleInvalidationPort: invalidationPort,
      });
    }

    it('rejects resigning the platform direct monitor with 409 MONITOR_PLATFORM_DIRECT_PROTECTED', async () => {
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildMonitorRecord({
          id: 'monPlat00001',
          accountId: 'adm000000001',
          isPlatformDirect: true,
        })
      );

      const service = buildService(new FailClosedStaffLifecycleGuardStub());

      await expectApiError(
        service.startOrCompleteResignation('adm000000001', 'monPlat00001', 'Attempt resign'),
        409,
        'MONITOR_PLATFORM_DIRECT_PROTECTED'
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('rejects admin self-resignation with 409 before the fail-closed guard and writes nothing', async () => {
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(
        buildMonitorRecord({ accountId: 'adm000000001' })
      );

      // FailClosed stub reports isReady() === false; the self-resign ban must still win.
      const service = buildService(new FailClosedStaffLifecycleGuardStub());

      await expectApiError(
        service.startOrCompleteResignation(
          'adm000000001',
          'mp0000000001',
          'Stepping down',
          'trace-self-1'
        ),
        409,
        'MONITOR_SELF_RESIGN_FORBIDDEN'
      );

      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(invalidationPort.invalidateAccounts).not.toHaveBeenCalled();
    });

    it('passes the reason and traceId through to resignation logs', async () => {
      const existing = buildMonitorRecord();
      const resigned = buildMonitorRecord({
        status: 'RESIGNED',
        resignedAt: new Date('2026-12-14T00:00:00Z'),
        resignedBy: 'adm000000001',
      });
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(existing);
      monitorProfileMapper.update.mockResolvedValue(resigned);

      const service = buildService();
      const result = await service.startOrCompleteResignation(
        'adm000000001',
        'mp0000000001',
        'Relocating',
        'trace-resign-1'
      );

      expect(result).toBe(resigned);
      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        'mp0000000001',
        {
          status: 'RESIGNED',
          resignedAt: expect.any(Date),
          resignedBy: 'adm000000001',
        },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'MONITOR',
          entityId: 'mp0000000001',
          fromStatus: 'ACTIVE',
          toStatus: 'RESIGNED',
          triggerSource: 'MONITOR_RESIGNED',
          actorAccountId: 'adm000000001',
          reason: 'Relocating',
          traceId: 'trace-resign-1',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'MONITOR_RESIGNED',
          targetId: 'mp0000000001',
          beforeState: { status: 'ACTIVE' },
          afterState: { status: 'RESIGNED', reason: 'Relocating' },
          traceId: 'trace-resign-1',
        }),
        mockClient
      );
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accMonitor01']);
    });

    it('truncates the status log reason to 200 chars while keeping the full reason in audit state', async () => {
      const existing = buildMonitorRecord();
      const resigned = buildMonitorRecord({ status: 'RESIGNED' });
      monitorProfileMapper.findByIdForUpdate.mockResolvedValue(existing);
      monitorProfileMapper.update.mockResolvedValue(resigned);

      const longReason = 'R'.repeat(300);

      await buildService().startOrCompleteResignation(
        'adm000000001',
        'mp0000000001',
        longReason,
        'trace-long-reason'
      );

      const statusLogInput = staffStatusLogMapper.append.mock.calls[0][0];
      expect(statusLogInput.reason).toHaveLength(200);
      expect(statusLogInput.reason).toBe(longReason.slice(0, 200));

      const auditInput = auditLogMapper.append.mock.calls[0][0];
      expect(auditInput.afterState).toEqual({
        status: 'RESIGNED',
        reason: longReason,
      });
    });

    it('re-appoints a RESIGNED profile in place without create, clearing resignation fields', async () => {
      const resigned = buildMonitorRecord({
        status: 'RESIGNED',
        displayName: 'Old Name',
        phone: '+8613800000001',
        wechatQrKey: 'dream/monitors/qr/old.png',
        resignedAt: new Date('2026-11-01T00:00:00Z'),
        resignedBy: 'admOld000001',
        handoverFrozenAt: new Date('2026-11-01T00:00:00Z'),
        handoverExpiresAt: new Date('2026-11-08T00:00:00Z'),
      });
      const reactivated = buildMonitorRecord({
        status: 'ACTIVE',
        displayName: 'New Name',
        phone: '+8613900000009',
        wechatQrKey: 'dream/monitors/qr/new.png',
        appointedBy: 'adm000000002',
        appointedAt: new Date('2026-12-14T00:00:00Z'),
      });
      monitorProfileMapper.findByAccountId.mockResolvedValue(resigned);
      monitorProfileMapper.update.mockResolvedValue(reactivated);
      // Simulate the unique-account violation any accidental re-insert would hit.
      monitorProfileMapper.create.mockRejectedValue(
        new Error('duplicate key value violates unique constraint "monitor_profiles_account_id_key"')
      );

      const service = buildService();
      const result = await service.appointMonitor(
        'adm000000002',
        {
          accountId: 'accMonitor01',
          displayName: 'New Name',
          phone: '+8613900000009',
          wechatQrKey: 'dream/monitors/qr/new.png',
        },
        'trace-reappoint-1'
      );

      expect(result).toBe(reactivated);
      expect(monitorProfileMapper.create).not.toHaveBeenCalled();
      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        'mp0000000001',
        {
          status: 'ACTIVE',
          displayName: 'New Name',
          phone: '+8613900000009',
          wechatQrKey: 'dream/monitors/qr/new.png',
          appointedBy: 'adm000000002',
          appointedAt: expect.any(Date),
          resignedAt: null,
          resignedBy: null,
          handoverFrozenAt: null,
          handoverExpiresAt: null,
        },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'MONITOR',
          entityId: 'mp0000000001',
          fromStatus: 'RESIGNED',
          toStatus: 'ACTIVE',
          triggerSource: 'MONITOR_REAPPOINTED',
          actorAccountId: 'adm000000002',
          traceId: 'trace-reappoint-1',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'MONITOR_REAPPOINTED',
          targetId: 'mp0000000001',
          beforeState: { status: 'RESIGNED', displayName: 'Old Name' },
          afterState: { status: 'ACTIVE', displayName: 'New Name' },
          traceId: 'trace-reappoint-1',
        }),
        mockClient
      );
    });

    it('still blocks HANDOVER_FROZEN profiles as already existing', async () => {
      monitorProfileMapper.findByAccountId.mockResolvedValue(
        buildMonitorRecord({ status: 'HANDOVER_FROZEN' })
      );

      const service = buildService();

      await expectApiError(
        service.appointMonitor('adm000000002', {
          accountId: 'accMonitor01',
          displayName: 'New Name',
        }),
        409,
        'MONITOR_ACCOUNT_ALREADY_EXISTS'
      );

      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(monitorProfileMapper.create).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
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
  // MonitorService.updateOwnQr
  // =========================================================================
  describe('MonitorService.updateOwnQr', () => {
    let monitorProfileMapper: jest.Mocked<MonitorProfileMapper>;
    let auditLogMapper: jest.Mocked<AuditLogMapper>;
    let staffStatusLogMapper: jest.Mocked<StaffStatusLogMapper>;
    let service: MonitorService;
    const NOW = Date.UTC(2026, 11, 20, 0, 0, 0);

    beforeEach(() => {
      monitorProfileMapper = {
        findByAccountId: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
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
        now: () => NOW,
      });
    });

    it('creates an ACTIVE profile with status and audit logs when no profile exists', async () => {
      monitorProfileMapper.findByAccountId.mockResolvedValue(null);
      const created = buildMonitorRecord({
        id: 'mpOwn0000001',
        accountId: 'accAdmin0001',
        displayName: 'Admin A',
        wechatQrKey: 'dream/monitors/qr/admin.png',
        appointedBy: 'accAdmin0001',
        appointedAt: new Date(NOW),
      });
      monitorProfileMapper.create.mockResolvedValue(created);

      const res = await service.updateOwnQr(
        'accAdmin0001',
        'dream/monitors/qr/admin.png',
        'Admin A',
        'trace-own-1'
      );

      expect(res).toBe(created);
      expect(monitorProfileMapper.create).toHaveBeenCalledWith(
        {
          accountId: 'accAdmin0001',
          status: 'ACTIVE',
          displayName: 'Admin A',
          wechatQrKey: 'dream/monitors/qr/admin.png',
          appointedBy: 'accAdmin0001',
          appointedAt: new Date(NOW),
        },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        {
          entityType: 'MONITOR',
          entityId: 'mpOwn0000001',
          fromStatus: null,
          toStatus: 'ACTIVE',
          triggerSource: 'MONITOR_APPOINTED',
          actorAccountId: 'accAdmin0001',
          traceId: 'trace-own-1',
        },
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        {
          actorAccountId: 'accAdmin0001',
          module: 'M1B',
          action: 'MONITOR_APPOINTED',
          targetType: 'monitor_profile',
          targetId: 'mpOwn0000001',
          beforeState: null,
          afterState: {
            accountId: 'accAdmin0001',
            displayName: 'Admin A',
            status: 'ACTIVE',
            wechatQrKey: 'dream/monitors/qr/admin.png',
          },
          traceId: 'trace-own-1',
        },
        mockClient
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
    });

    it('updates only wechatQrKey on an existing ACTIVE profile and writes MONITOR_QR_UPDATED', async () => {
      const existing = buildMonitorRecord({
        accountId: 'accAdmin0001',
        wechatQrKey: 'dream/monitors/qr/old.png',
      });
      const updated = buildMonitorRecord({
        accountId: 'accAdmin0001',
        wechatQrKey: 'dream/monitors/qr/new.png',
      });
      monitorProfileMapper.findByAccountId.mockResolvedValue(existing);
      monitorProfileMapper.update.mockResolvedValue(updated);

      const res = await service.updateOwnQr(
        'accAdmin0001',
        'dream/monitors/qr/new.png',
        'Admin A',
        'trace-own-2'
      );

      expect(res).toBe(updated);
      expect(monitorProfileMapper.findByAccountId).toHaveBeenCalledWith(
        'accAdmin0001',
        mockClient
      );
      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        existing.id,
        { wechatQrKey: 'dream/monitors/qr/new.png' },
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        {
          actorAccountId: 'accAdmin0001',
          module: 'M1B',
          action: 'MONITOR_QR_UPDATED',
          targetType: 'monitor_profile',
          targetId: existing.id,
          beforeState: { wechatQrKey: 'dream/monitors/qr/old.png' },
          afterState: { wechatQrKey: 'dream/monitors/qr/new.png' },
          traceId: 'trace-own-2',
        },
        mockClient
      );
      expect(monitorProfileMapper.create).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
    });

    it('rejects clearing QR with no profile using 404 MONITOR_NOT_FOUND and no writes', async () => {
      monitorProfileMapper.findByAccountId.mockResolvedValue(null);

      await expectApiError(service.updateOwnQr('accAdmin0001', null, 'Admin A'), 404, 'MONITOR_NOT_FOUND');

      expect(monitorProfileMapper.create).not.toHaveBeenCalled();
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('rejects a RESIGNED profile with 409 MONITOR_EDIT_FORBIDDEN and no update', async () => {
      monitorProfileMapper.findByAccountId.mockResolvedValue(
        buildMonitorRecord({ accountId: 'accAdmin0001', status: 'RESIGNED' })
      );

      await expectApiError(
        service.updateOwnQr('accAdmin0001', 'dream/monitors/qr/new.png', 'Admin A'),
        409,
        'MONITOR_EDIT_FORBIDDEN'
      );

      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(monitorProfileMapper.create).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // MonitorHandoverWorkflow
  // =========================================================================
  describe('MonitorHandoverWorkflow', () => {
    const NOW = Date.UTC(2026, 11, 14, 4, 0, 0);
    const MS_PER_DAY = 86_400_000;

    let fromMonitor: MonitorProfileRecord;
    let toMonitor: MonitorProfileRecord;
    let monitorProfileMapper: {
      findByIdForUpdate: jest.Mock;
      update: jest.Mock;
    };
    let teacherProfileMapper: {
      reassignTeachersToMonitor: jest.Mock;
    };
    let classMapper: {
      listActiveByMonitorForUpdate: jest.Mock;
      reassignActiveClassesToMonitor: jest.Mock;
    };
    let courseOrderMapper: {
      countPendingGroupByClass: jest.Mock;
    };
    let studentProfileMapper: {
      reassignTrialOwner: jest.Mock;
    };
    let staffStatusLogMapper: {
      append: jest.Mock;
    };
    let auditLogMapper: {
      append: jest.Mock;
    };
    let invalidationPort: jest.Mocked<StaffRoleInvalidationPort>;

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

    function buildWorkflow(): MonitorHandoverWorkflow {
      const studentProfileStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StudentProfileStatusLogMapper>;

      const trialStudentService = new TrialStudentService({
        db: mockDb,
        studentProfileMapper: studentProfileMapper as unknown as jest.Mocked<StudentProfileMapper>,
        studentProfileStatusLogMapper,
        auditLogMapper: auditLogMapper as unknown as jest.Mocked<AuditLogMapper>,
        staffAccountCheckPort: {
          checkEmailForTrialClaim: jest.fn(),
        },
      });

      return new MonitorHandoverWorkflow({
        db: mockDb,
        monitorProfileMapper:
          monitorProfileMapper as unknown as jest.Mocked<MonitorProfileMapper>,
        teacherProfileMapper:
          teacherProfileMapper as unknown as jest.Mocked<TeacherProfileMapper>,
        classMapper: classMapper as unknown as jest.Mocked<ClassMapper>,
        courseOrderMapper: courseOrderMapper as unknown as jest.Mocked<CourseOrderMapper>,
        trialStudentService,
        staffStatusLogMapper:
          staffStatusLogMapper as unknown as jest.Mocked<StaffStatusLogMapper>,
        auditLogMapper: auditLogMapper as unknown as jest.Mocked<AuditLogMapper>,
        staffRoleInvalidationPort: invalidationPort,
        now: () => NOW,
      });
    }

    beforeEach(() => {
      fromMonitor = buildMonitorRecord({ id: 'mp0000000001', accountId: 'accMonitor01' });
      toMonitor = buildMonitorRecord({ id: 'mp0000000002', accountId: 'accMonitor02' });

      monitorProfileMapper = {
        findByIdForUpdate: jest
          .fn()
          .mockResolvedValueOnce(fromMonitor)
          .mockResolvedValueOnce(toMonitor),
        update: jest.fn(),
      };

      teacherProfileMapper = {
        reassignTeachersToMonitor: jest
          .fn()
          .mockResolvedValue([buildTeacherRecord({ monitorProfileId: 'mp0000000002' })]),
      };

      classMapper = {
        listActiveByMonitorForUpdate: jest.fn().mockResolvedValue([]),
        reassignActiveClassesToMonitor: jest.fn().mockResolvedValue([]),
      };

      courseOrderMapper = {
        countPendingGroupByClass: jest.fn().mockResolvedValue(0),
      };

      studentProfileMapper = {
        reassignTrialOwner: jest.fn().mockResolvedValue([trialProfile]),
      };

      staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      };

      auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      };

      invalidationPort = {
        invalidateAccounts: jest.fn().mockResolvedValue(undefined),
      };
    });

    it('freezes an ACTIVE source and reassigns teachers, trial students and active classes', async () => {
      const activeClasses = [
        buildGroupClassRecord({ id: 'cls000000001', name: 'Phonics Group A' }),
        buildGroupClassRecord({ id: 'cls000000002', name: 'Math Group B' }),
      ];
      classMapper.listActiveByMonitorForUpdate.mockResolvedValueOnce(activeClasses);
      classMapper.reassignActiveClassesToMonitor.mockResolvedValueOnce(
        activeClasses.map((groupClass) => ({
          ...groupClass,
          monitorProfileId: 'mp0000000002',
        }))
      );
      monitorProfileMapper.update.mockResolvedValueOnce(
        buildMonitorRecord({
          id: 'mp0000000001',
          accountId: 'accMonitor01',
          status: 'HANDOVER_FROZEN',
          handoverFrozenAt: new Date(NOW),
          handoverExpiresAt: new Date(NOW + 7 * MS_PER_DAY),
        })
      );

      const workflow = buildWorkflow();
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
      expect(result.reassignedClassCount).toBe(2);
      expect(result.reassignedClasses).toEqual([
        { id: 'cls000000001', name: 'Phonics Group A' },
        { id: 'cls000000002', name: 'Math Group B' },
      ]);
      expect(classMapper.listActiveByMonitorForUpdate).toHaveBeenCalledWith(
        'mp0000000001',
        mockClient
      );
      expect(courseOrderMapper.countPendingGroupByClass).toHaveBeenCalledTimes(2);
      expect(
        classMapper.listActiveByMonitorForUpdate.mock.invocationCallOrder[0]
      ).toBeLessThan(monitorProfileMapper.update.mock.invocationCallOrder[0]);
      expect(classMapper.reassignActiveClassesToMonitor).toHaveBeenCalledWith(
        'mp0000000001',
        'mp0000000002',
        ['cls000000001', 'cls000000002'],
        mockClient
      );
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
      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        'mp0000000001',
        {
          status: 'HANDOVER_FROZEN',
          handoverFrozenAt: new Date(NOW),
          handoverExpiresAt: new Date(NOW + 7 * MS_PER_DAY),
        },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'MONITOR',
          entityId: 'mp0000000001',
          fromStatus: 'ACTIVE',
          toStatus: 'HANDOVER_FROZEN',
          triggerSource: 'MONITOR_HANDOVER',
          metadata: expect.objectContaining({
            toMonitorId: 'mp0000000002',
            reassignedClassCount: 2,
          }),
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'MONITOR_HANDOVER_EXECUTED',
          beforeState: { status: 'ACTIVE', monitorProfileId: 'mp0000000001' },
          afterState: expect.objectContaining({
            status: 'HANDOVER_FROZEN',
            reassignedClassCount: 2,
          }),
        }),
        mockClient
      );
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accMonitor01']);
    });

    it('re-runs handover for a HANDOVER_FROZEN source, refreshing the freeze window and using the actual fromStatus', async () => {
      fromMonitor = buildMonitorRecord({
        id: 'mp0000000001',
        accountId: 'accMonitor01',
        status: 'HANDOVER_FROZEN',
        handoverFrozenAt: new Date(NOW - 2 * MS_PER_DAY),
        handoverExpiresAt: new Date(NOW + 5 * MS_PER_DAY),
      });
      monitorProfileMapper.findByIdForUpdate = jest
        .fn()
        .mockResolvedValueOnce(fromMonitor)
        .mockResolvedValueOnce(toMonitor);
      monitorProfileMapper.update.mockResolvedValueOnce(
        buildMonitorRecord({
          id: 'mp0000000001',
          accountId: 'accMonitor01',
          status: 'HANDOVER_FROZEN',
          handoverFrozenAt: new Date(NOW),
          handoverExpiresAt: new Date(NOW + 7 * MS_PER_DAY),
        })
      );

      const workflow = buildWorkflow();
      await workflow.executeHandover('adm01', 'mp0000000001', 'mp0000000002', 'Retry', 'trace-2');

      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        'mp0000000001',
        {
          status: 'HANDOVER_FROZEN',
          handoverFrozenAt: new Date(NOW),
          handoverExpiresAt: new Date(NOW + 7 * MS_PER_DAY),
        },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'MONITOR',
          entityId: 'mp0000000001',
          fromStatus: 'HANDOVER_FROZEN',
          toStatus: 'HANDOVER_FROZEN',
          triggerSource: 'MONITOR_HANDOVER',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'MONITOR_HANDOVER_EXECUTED',
          beforeState: { status: 'HANDOVER_FROZEN', monitorProfileId: 'mp0000000001' },
        }),
        mockClient
      );
    });

    it('rejects handover when source monitor is platform direct, while allowing it as target', async () => {
      const platformDirect = buildMonitorRecord({
        id: 'mp0000000001',
        accountId: 'accAdminPlat',
        displayName: 'Platform Direct',
        isPlatformDirect: true,
      });
      monitorProfileMapper.findByIdForUpdate = jest
        .fn()
        .mockResolvedValueOnce(platformDirect)
        .mockResolvedValueOnce(toMonitor);

      await expectApiError(
        buildWorkflow().executeHandover('adm01', 'mp0000000001', 'mp0000000002', 'Blocked'),
        409,
        'MONITOR_PLATFORM_DIRECT_PROTECTED'
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(teacherProfileMapper.reassignTeachersToMonitor).not.toHaveBeenCalled();
      expect(classMapper.reassignActiveClassesToMonitor).not.toHaveBeenCalled();
      expect(studentProfileMapper.reassignTrialOwner).not.toHaveBeenCalled();

      monitorProfileMapper.findByIdForUpdate = jest
        .fn()
        .mockResolvedValueOnce(fromMonitor)
        .mockResolvedValueOnce(
          buildMonitorRecord({
            id: 'mp0000000002',
            accountId: 'accAdminPlat',
            displayName: 'Platform Direct',
            isPlatformDirect: true,
          })
        );
      monitorProfileMapper.update.mockResolvedValueOnce(
        buildMonitorRecord({
          id: 'mp0000000001',
          status: 'HANDOVER_FROZEN',
          handoverFrozenAt: new Date(NOW),
          handoverExpiresAt: new Date(NOW + 7 * MS_PER_DAY),
        })
      );

      const allowed = await buildWorkflow().executeHandover(
        'adm01',
        'mp0000000001',
        'mp0000000002',
        'Handover to platform direct'
      );
      expect(allowed.toMonitor.isPlatformDirect).toBe(true);
      expect(allowed.fromMonitor.status).toBe('HANDOVER_FROZEN');
    });

    it('rejects a RESIGNED source or non-ACTIVE target with 409 MONITOR_NOT_ACTIVE and writes nothing', async () => {
      const resignedSource = buildMonitorRecord({
        id: 'mp0000000001',
        accountId: 'accMonitor01',
        status: 'RESIGNED',
      });
      monitorProfileMapper.findByIdForUpdate = jest
        .fn()
        .mockResolvedValueOnce(resignedSource)
        .mockResolvedValueOnce(toMonitor);

      await expectApiError(
        buildWorkflow().executeHandover('adm01', 'mp0000000001', 'mp0000000002', 'Invalid'),
        409,
        'MONITOR_NOT_ACTIVE'
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(teacherProfileMapper.reassignTeachersToMonitor).not.toHaveBeenCalled();
      expect(classMapper.reassignActiveClassesToMonitor).not.toHaveBeenCalled();
      expect(studentProfileMapper.reassignTrialOwner).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();

      const frozenTarget = buildMonitorRecord({
        id: 'mp0000000002',
        accountId: 'accMonitor02',
        status: 'HANDOVER_FROZEN',
      });
      monitorProfileMapper.findByIdForUpdate = jest
        .fn()
        .mockResolvedValueOnce(fromMonitor)
        .mockResolvedValueOnce(frozenTarget);

      await expectApiError(
        buildWorkflow().executeHandover('adm01', 'mp0000000001', 'mp0000000002', 'Invalid'),
        409,
        'MONITOR_NOT_ACTIVE'
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
    });

    it('throws 409 MONITOR_HANDOVER_CLASS_HAS_PENDING_ORDERS with blockedClasses and writes nothing', async () => {
      classMapper.listActiveByMonitorForUpdate.mockResolvedValueOnce([
        buildGroupClassRecord({ id: 'cls000000001', name: 'Phonics Group A' }),
        buildGroupClassRecord({ id: 'cls000000002', name: 'Math Group B' }),
      ]);
      courseOrderMapper.countPendingGroupByClass
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(2);

      const error = await expectApiError(
        buildWorkflow().executeHandover('adm01', 'mp0000000001', 'mp0000000002', 'Blocked'),
        409,
        'MONITOR_HANDOVER_CLASS_HAS_PENDING_ORDERS'
      );

      expect((error as ApiError & { details?: unknown }).details).toEqual({
        blockedClasses: [
          {
            classId: 'cls000000002',
            className: 'Math Group B',
            pendingOrderCount: 2,
          },
        ],
      });
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(classMapper.reassignActiveClassesToMonitor).not.toHaveBeenCalled();
      expect(teacherProfileMapper.reassignTeachersToMonitor).not.toHaveBeenCalled();
      expect(studentProfileMapper.reassignTrialOwner).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(invalidationPort.invalidateAccounts).not.toHaveBeenCalled();
    });

    it('rejects same-monitor handover, locks reverse ID order, and handles 404 monitor', async () => {
      await expectApiError(
        buildWorkflow().executeHandover('adm01', 'mp0000000001', 'mp0000000001', 'Same'),
        400,
        'SAME_MONITOR_HANDOVER'
      );

      monitorProfileMapper.findByIdForUpdate = jest
        .fn()
        .mockResolvedValueOnce(buildMonitorRecord({ id: 'mp0000000002', status: 'ACTIVE' }))
        .mockResolvedValueOnce(null);
      await expectApiError(
        buildWorkflow().executeHandover('adm01', 'mp0000000009', 'mp0000000002', 'Missing'),
        404,
        'MONITOR_NOT_FOUND'
      );
      expect(monitorProfileMapper.findByIdForUpdate).toHaveBeenNthCalledWith(
        1,
        'mp0000000002',
        mockClient
      );
      expect(monitorProfileMapper.findByIdForUpdate).toHaveBeenNthCalledWith(
        2,
        'mp0000000009',
        mockClient
      );
    });

    it('cancelHandover requires HANDOVER_FROZEN status and writes nothing otherwise', async () => {
      monitorProfileMapper.findByIdForUpdate = jest
        .fn()
        .mockResolvedValueOnce(buildMonitorRecord({ status: 'ACTIVE' }));

      await expectApiError(
        buildWorkflow().cancelHandover('adm01', 'mp0000000001', 'No longer needed'),
        409,
        'MONITOR_NOT_FROZEN'
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
      expect(staffStatusLogMapper.append).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(invalidationPort.invalidateAccounts).not.toHaveBeenCalled();
    });

    it('cancelHandover returns 404 MONITOR_NOT_FOUND for a missing monitor', async () => {
      monitorProfileMapper.findByIdForUpdate = jest.fn().mockResolvedValueOnce(null);

      await expectApiError(
        buildWorkflow().cancelHandover('adm01', 'mp0000000009'),
        404,
        'MONITOR_NOT_FOUND'
      );
      expect(monitorProfileMapper.update).not.toHaveBeenCalled();
    });

    it('cancelHandover clears freeze fields, logs HANDOVER_FROZEN -> ACTIVE, and invalidates the account', async () => {
      const frozenMonitor = buildMonitorRecord({
        id: 'mp0000000001',
        accountId: 'accMonitor01',
        status: 'HANDOVER_FROZEN',
        handoverFrozenAt: new Date(NOW - MS_PER_DAY),
        handoverExpiresAt: new Date(NOW + 6 * MS_PER_DAY),
      });
      const unfrozen = buildMonitorRecord({
        id: 'mp0000000001',
        accountId: 'accMonitor01',
        status: 'ACTIVE',
      });
      monitorProfileMapper.findByIdForUpdate = jest.fn().mockResolvedValueOnce(frozenMonitor);
      monitorProfileMapper.update.mockResolvedValueOnce(unfrozen);

      const result = await buildWorkflow().cancelHandover(
        'adm01',
        'mp0000000001',
        'Situation resolved',
        'trace-cancel-1'
      );

      expect(result).toBe(unfrozen);
      expect(monitorProfileMapper.update).toHaveBeenCalledWith(
        'mp0000000001',
        {
          status: 'ACTIVE',
          handoverFrozenAt: null,
          handoverExpiresAt: null,
        },
        mockClient
      );
      expect(staffStatusLogMapper.append).toHaveBeenCalledTimes(1);
      expect(staffStatusLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'MONITOR',
          entityId: 'mp0000000001',
          fromStatus: 'HANDOVER_FROZEN',
          toStatus: 'ACTIVE',
          triggerSource: 'MONITOR_HANDOVER_CANCELLED',
          actorAccountId: 'adm01',
          reason: 'Situation resolved',
          metadata: { assetsReverted: false },
          traceId: 'trace-cancel-1',
        }),
        mockClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledTimes(1);
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'MONITOR_HANDOVER_CANCELLED',
          targetType: 'monitor_profile',
          targetId: 'mp0000000001',
          beforeState: expect.objectContaining({ status: 'HANDOVER_FROZEN' }),
          afterState: {
            status: 'ACTIVE',
            reason: 'Situation resolved',
            assetsReverted: false,
          },
          traceId: 'trace-cancel-1',
        }),
        mockClient
      );
      expect(invalidationPort.invalidateAccounts).toHaveBeenCalledWith(['accMonitor01']);
    });

    it('truncates status-log reason to 200 chars while keeping full reason in audit for executeHandover and cancelHandover', async () => {
      const longReason = 'R'.repeat(250);
      const expectedTruncated = longReason.slice(0, 200);

      monitorProfileMapper.update.mockResolvedValueOnce(
        buildMonitorRecord({
          id: 'mp0000000001',
          accountId: 'accMonitor01',
          status: 'HANDOVER_FROZEN',
          handoverFrozenAt: new Date(NOW),
          handoverExpiresAt: new Date(NOW + 7 * MS_PER_DAY),
        })
      );

      await buildWorkflow().executeHandover(
        'adm01',
        'mp0000000001',
        'mp0000000002',
        longReason,
        'trace-long-exec'
      );

      const execLogArg = staffStatusLogMapper.append.mock.calls[0][0];
      expect(execLogArg.reason).toHaveLength(200);
      expect(execLogArg.reason).toBe(expectedTruncated);
      const execAuditArg = auditLogMapper.append.mock.calls
        .map((call) => call[0] as { action?: string; afterState?: { reason?: string } })
        .find((entry) => entry.action === 'MONITOR_HANDOVER_EXECUTED');
      expect(execAuditArg?.afterState?.reason).toBe(longReason);

      staffStatusLogMapper.append.mockClear();
      auditLogMapper.append.mockClear();

      const frozenMonitor = buildMonitorRecord({
        id: 'mp0000000001',
        accountId: 'accMonitor01',
        status: 'HANDOVER_FROZEN',
        handoverFrozenAt: new Date(NOW - MS_PER_DAY),
        handoverExpiresAt: new Date(NOW + 6 * MS_PER_DAY),
      });
      monitorProfileMapper.findByIdForUpdate = jest.fn().mockResolvedValueOnce(frozenMonitor);
      monitorProfileMapper.update.mockResolvedValueOnce(
        buildMonitorRecord({
          id: 'mp0000000001',
          accountId: 'accMonitor01',
          status: 'ACTIVE',
        })
      );

      await buildWorkflow().cancelHandover(
        'adm01',
        'mp0000000001',
        longReason,
        'trace-long-cancel'
      );

      const cancelLogArg = staffStatusLogMapper.append.mock.calls[0][0];
      expect(cancelLogArg.reason).toHaveLength(200);
      expect(cancelLogArg.reason).toBe(expectedTruncated);
      const cancelAuditArg = auditLogMapper.append.mock.calls
        .map((call) => call[0] as { action?: string; afterState?: { reason?: string } })
        .find((entry) => entry.action === 'MONITOR_HANDOVER_CANCELLED');
      expect(cancelAuditArg?.afterState?.reason).toBe(longReason);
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
      const monitorProfileMapper = {
        findPlatformDirect: jest.fn().mockResolvedValue(
          buildMonitorRecord({
            id: 'monPlat00001',
            accountId: 'accAdminPlat',
            isPlatformDirect: true,
          })
        ),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      const staffStatusLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        monitorProfileMapper,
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

    it('rejects createTeacher without accountEmail or accountId with 400 VALIDATION_FAILED', async () => {
      const teacherProfileMapper = {
        findByAccountId: jest.fn(),
        create: jest.fn(),
      } as unknown as jest.Mocked<TeacherProfileMapper>;
      const staffStatusLogMapper = {
        append: jest.fn(),
      } as unknown as jest.Mocked<StaffStatusLogMapper>;
      const auditLogMapper = {
        append: jest.fn(),
      } as unknown as jest.Mocked<AuditLogMapper>;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        staffStatusLogMapper,
        auditLogMapper,
      });

      await expectApiError(
        service.createTeacher('adm01', { displayName: 'No Email' }),
        400,
        'VALIDATION_FAILED'
      );
      expect(teacherProfileMapper.create).not.toHaveBeenCalled();
    });
  });

  describe('UI-T2 single-entity teacher detail queries', () => {
    it('returns admin teacher detail with email projection and pending price schedule', async () => {
      const detailRecord = {
        id: 'tchDetail001',
        accountId: 'accTeacher01',
        monitorProfileId: 'monProf00001',
        status: 'ACTIVE' as const,
        displayName: 'Teacher Detail',
        nationalityTimezone: 'UTC+8',
        currentPriceTierId: 'tier00000001',
        introZh: 'Intro',
        introEn: 'Intro',
        photoKey: null,
        avatarCropKey: null,
        avatarCropSourceKey: null,
        galleryPhotos: [],
        videoKey: null,
        classinQrKey: null,
        resignationDate: null,
        monitorDisplayName: 'Monitor A',
        priceTierPoints: 50,
        priceTierIcon: '⭐',
        priceTierLabelZh: 'Standard',
        priceTierLabelEn: 'Standard',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        deletedAt: null,
      };
      const teacherProfileMapper = {
        findByIdWithDetails: jest.fn().mockResolvedValue(detailRecord),
      } as unknown as jest.Mocked<TeacherProfileMapper>;
      const teacherPriceScheduleMapper = {
        findPendingByTeacherId: jest.fn().mockResolvedValue({
          id: 'tps000000001',
          teacherProfileId: 'tchDetail001',
          fromPriceTierId: 'tier00000001',
          toPriceTierId: 'tier00000002',
          effectiveDate: '2027-02-01',
          status: 'PENDING',
        }),
      } as unknown as jest.Mocked<TeacherPriceScheduleMapper>;
      const priceTierMapper = {
        findById: jest.fn().mockResolvedValue({
          id: 'tier00000002',
          points: 60,
          icon: '🌟',
          labelZh: 'Senior',
          labelEn: 'Senior',
          status: 'ACTIVE',
        }),
      } as unknown as jest.Mocked<PriceTierMapper>;
      const accountLookupPort = {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            [
              'accTeacher01',
              {
                id: 'accTeacher01',
                email: 'teacher@example.com',
                accountStatus: 'ACTIVE',
                bannedUntil: null,
                lockedUntil: null,
                deletedAt: null,
              },
            ],
          ])
        ),
      } as unknown as AuthAccountPort;

      const service = new TeacherService({
        db: mockDb,
        teacherProfileMapper,
        teacherPriceScheduleMapper,
        priceTierMapper,
        accountLookupPort,
      });

      const masked = await service.getAdminTeacherById('tchDetail001', {
        includePlaintextEmail: false,
      });
      expect(masked.emailPlaintext).toBeNull();
      expect(masked.emailMasked).toBe('te***@example.com');
      expect(masked.pendingPriceSchedule).toEqual({
        id: 'tps000000001',
        toPriceTierId: 'tier00000002',
        toPriceTierPoints: 60,
        toPriceTierIcon: '🌟',
        toPriceTierLabelZh: 'Senior',
        toPriceTierLabelEn: 'Senior',
        effectiveDate: '2027-02-01',
      });

      const plain = await service.getAdminTeacherById('tchDetail001', {
        includePlaintextEmail: true,
      });
      expect(plain.emailPlaintext).toBe('teacher@example.com');
    });

    it('throws 404 TEACHER_NOT_FOUND when admin teacher detail is missing or soft-deleted', async () => {
      const teacherProfileMapper = {
        findByIdWithDetails: jest.fn().mockResolvedValue(null),
      } as unknown as jest.Mocked<TeacherProfileMapper>;
      const service = new TeacherService({ db: mockDb, teacherProfileMapper });

      await expectApiError(
        service.getAdminTeacherById('tchMissing01'),
        404,
        'TEACHER_NOT_FOUND'
      );
    });

    it('enforces ownership on getMonitorTeacherById (200 owner, 403 non-owner, 404 missing)', async () => {
      const owned = {
        id: 'tchOwned0001',
        accountId: 'accTeacher01',
        monitorProfileId: 'monProf00001',
        status: 'ACTIVE' as const,
        displayName: 'Owned Teacher',
        nationalityTimezone: 'UTC+8',
        currentPriceTierId: 'tier00000001',
        introZh: '',
        introEn: '',
        photoKey: null,
        avatarCropKey: null,
        avatarCropSourceKey: null,
        galleryPhotos: [],
        videoKey: null,
        classinQrKey: null,
        resignationDate: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        deletedAt: null,
      };
      const other = { ...owned, id: 'tchOther0001', monitorProfileId: 'monProf00002' };

      const teacherProfileMapper = {
        findById: jest
          .fn()
          .mockResolvedValueOnce(owned)
          .mockResolvedValueOnce(other)
          .mockResolvedValueOnce(null),
      } as unknown as jest.Mocked<TeacherProfileMapper>;

      const service = new TeacherService({ db: mockDb, teacherProfileMapper });

      const result = await service.getMonitorTeacherById('monProf00001', 'tchOwned0001');
      expect(result.id).toBe('tchOwned0001');
      expect((result as { emailPlaintext?: unknown }).emailPlaintext).toBeUndefined();

      await expectApiError(
        service.getMonitorTeacherById('monProf00001', 'tchOther0001'),
        403,
        'FORBIDDEN'
      );

      await expectApiError(
        service.getMonitorTeacherById('monProf00001', 'tchMissing01'),
        404,
        'TEACHER_NOT_FOUND'
      );
    });
  });
});
