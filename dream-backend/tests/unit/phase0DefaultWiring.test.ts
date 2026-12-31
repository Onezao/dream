/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';
process.env.DB_URL = process.env.DB_URL || 'postgresql://localhost:5432/dream_test';

import type { FastifyInstance } from 'fastify';
import {
  AuditLogMapper,
  CoursewareMapper,
  CoursewareService,
  IdentityContextService,
  LearningProgressMapper,
  MonitorProfileMapper,
  MonitorService,
  PriceTierMapper,
  PriceTierService,
  RoleResolutionSnapshot,
  StaffLifecycleGuardAdapter,
  StaffStatusLogMapper,
  StudentProfileMapper,
} from '@topeetop/dream-core';
import { buildApp } from '../../src/app.js';
import { resetConfigCache } from '../../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../../src/middlewares/auth.middleware.js';
import { CoursewareUsageAdapter } from '../../src/adapters/coursewareUsage.adapter.js';
import { PriceTierUsageAdapter } from '../../src/adapters/priceTierUsage.adapter.js';
import { StaffRoleInvalidationAdapter } from '../../src/adapters/staffRoleInvalidation.adapter.js';
import { TeacherStudentAccessAdapter } from '../../src/adapters/teacherStudentAccess.adapter.js';

const adminSnapshot: RoleResolutionSnapshot = {
  accountId: 'accAdmin0001',
  primaryRole: 'admin',
  effectiveRoles: ['admin'],
  adminAccount: { id: 'admAcc000001', displayName: 'Admin A', isPermanentPrimary: true },
  monitorProfile: null,
  teacherProfile: null,
};

const teacherSnapshot: RoleResolutionSnapshot = {
  accountId: 'accTeacher01',
  primaryRole: 'teacher',
  effectiveRoles: ['teacher'],
  adminAccount: null,
  monitorProfile: null,
  teacherProfile: { id: 'tchProf00001', displayName: 'Teacher A', status: 'ACTIVE' },
};

function authHeaders(accountId: string) {
  return {
    authorization: 'Bearer mock-access-token',
    'x-account-id': accountId,
  };
}

function studentProfileRecord() {
  return {
    id: 'stuProf00001',
    accountId: 'accParent001',
    status: 'ACTIVE',
    realName: 'Student A',
    englishName: 'Student',
    surnameInitial: 'A',
    age: 8,
    nickname: 'StudentA8',
    nicknameSuffix: 'a',
    gender: 'MALE',
    birthDate: null,
    avatarKey: null,
    preferredCourseTypeIds: [],
    archiveReasonType: null,
    preferredScheduleSlots: [],
    studentNote: '',
    noteVersion: 1,
    schedulePrefVersion: 1,
    trialOwnerMonitorId: null,
    trialContact: null,
    contactInfo: '',
    classinQrKey: null,
    claimedAt: null,
    archivedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    lastTrialTsSettledAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
  };
}

describe('M1 Phase 0 default composition-root wiring', () => {
  let app: FastifyInstance;
  let mockIdentityService: jest.Mocked<IdentityContextService>;

  beforeAll(async () => {
    resetConfigCache();
    resetIdentityContextService();

    mockIdentityService = {
      resolveRolesFromCache: jest.fn(async (accountId: string) => {
        if (accountId === 'accAdmin0001') return adminSnapshot;
        if (accountId === 'accTeacher01') return teacherSnapshot;
        return adminSnapshot;
      }),
      verifyPermanentMasterAdminFromDb: jest.fn(async (accountId: string) => {
        if (accountId !== 'accAdmin0001') {
          throw Object.assign(new Error('Permanent master admin privilege required'), {
            statusCode: 403,
            code: 'PERMANENT_MASTER_ADMIN_REQUIRED',
          });
        }
        return {
          id: 'admAcc000001',
          accountId: 'accAdmin0001',
          displayName: 'Admin A',
          isPermanentPrimary: true,
          status: 'ACTIVE',
        };
      }),
    } as unknown as jest.Mocked<IdentityContextService>;

    app = await buildApp({
      identityService: mockIdentityService,
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      enableCompression: false,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    resetActiveAccountLookup();
    resetIdentityContextService();
    resetConfigCache();
  });

  beforeEach(() => {
    setActiveAccountLookup(async (id) => ({
      id,
      email: 'active@topee.top',
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));
  });

  afterEach(() => {
    resetActiveAccountLookup();
    jest.restoreAllMocks();
  });

  it('wires PriceTierUsageAdapter by default so deleting an unused tier returns 200, not 503', async () => {
    jest
      .spyOn(PriceTierService.prototype as unknown as {
        runTx: (fn: (client: unknown) => Promise<unknown>) => Promise<unknown>;
      }, 'runTx')
      .mockImplementation(async (fn) => fn({}));
    jest
      .spyOn(PriceTierMapper.prototype, 'findById')
      .mockResolvedValue({ id: 'tier00000001', status: 'DISABLED' } as never);
    jest.spyOn(PriceTierMapper.prototype, 'softDelete').mockResolvedValue(true);
    jest.spyOn(AuditLogMapper.prototype, 'append').mockResolvedValue({} as never);
    const usageSpy = jest
      .spyOn(PriceTierUsageAdapter.prototype, 'isPriceTierUsed')
      .mockResolvedValueOnce(false);

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/admin/price-tiers/tier00000001',
      headers: authHeaders('accAdmin0001'),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ deleted: true });
    expect(usageSpy).toHaveBeenCalledWith('tier00000001', expect.anything());
  });

  it('returns 409 PRICE_TIER_IN_USE when the default adapter reports usage', async () => {
    jest
      .spyOn(PriceTierService.prototype as unknown as {
        runTx: (fn: (client: unknown) => Promise<unknown>) => Promise<unknown>;
      }, 'runTx')
      .mockImplementation(async (fn) => fn({}));
    jest
      .spyOn(PriceTierMapper.prototype, 'findById')
      .mockResolvedValue({ id: 'tier00000001', status: 'DISABLED' } as never);
    jest.spyOn(PriceTierMapper.prototype, 'softDelete').mockResolvedValue(true);
    jest.spyOn(AuditLogMapper.prototype, 'append').mockResolvedValue({} as never);
    jest
      .spyOn(PriceTierUsageAdapter.prototype, 'isPriceTierUsed')
      .mockResolvedValueOnce(true);

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/admin/price-tiers/tier00000001',
      headers: authHeaders('accAdmin0001'),
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('PRICE_TIER_IN_USE');
  });

  it('wires CoursewareUsageAdapter by default so deleting an unused courseware returns 200, not 503', async () => {
    jest
      .spyOn(CoursewareService.prototype as unknown as {
        runTx: (fn: (client: unknown) => Promise<unknown>) => Promise<unknown>;
      }, 'runTx')
      .mockImplementation(async (fn) => fn({}));
    jest
      .spyOn(CoursewareMapper.prototype, 'findById')
      .mockResolvedValue({ id: 'cw0000000001', status: 'DISABLED' } as never);
    jest.spyOn(LearningProgressMapper.prototype, 'existsAnyByCoursewareId').mockResolvedValue(false);
    jest.spyOn(CoursewareMapper.prototype, 'softDelete').mockResolvedValue(true);
    jest.spyOn(AuditLogMapper.prototype, 'append').mockResolvedValue({} as never);
    const usageSpy = jest
      .spyOn(CoursewareUsageAdapter.prototype, 'isCoursewareOrLevelInUse')
      .mockResolvedValueOnce(false);

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/coursewares/cw0000000001',
      headers: authHeaders('accAdmin0001'),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ deleted: true });
    expect(usageSpy).toHaveBeenCalledWith('cw0000000001', undefined, expect.anything());
  });

  it('returns 409 COURSEWARE_IN_USE when the default adapter reports usage', async () => {
    jest
      .spyOn(CoursewareService.prototype as unknown as {
        runTx: (fn: (client: unknown) => Promise<unknown>) => Promise<unknown>;
      }, 'runTx')
      .mockImplementation(async (fn) => fn({}));
    jest
      .spyOn(CoursewareMapper.prototype, 'findById')
      .mockResolvedValue({ id: 'cw0000000001', status: 'DISABLED' } as never);
    jest.spyOn(LearningProgressMapper.prototype, 'existsAnyByCoursewareId').mockResolvedValue(false);
    jest.spyOn(CoursewareMapper.prototype, 'softDelete').mockResolvedValue(true);
    jest.spyOn(AuditLogMapper.prototype, 'append').mockResolvedValue({} as never);
    jest
      .spyOn(CoursewareUsageAdapter.prototype, 'isCoursewareOrLevelInUse')
      .mockResolvedValueOnce(true);

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/dream/v1/coursewares/cw0000000001',
      headers: authHeaders('accAdmin0001'),
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('COURSEWARE_IN_USE');
  });

  it('wires TeacherStudentAccessAdapter by default so the teacher drawer denies without access', async () => {
    jest
      .spyOn(StudentProfileMapper.prototype, 'findById')
      .mockResolvedValue(studentProfileRecord() as never);
    const accessSpy = jest
      .spyOn(TeacherStudentAccessAdapter.prototype, 'hasActiveStudentAccess')
      .mockResolvedValueOnce(false);

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/teacher/student-profiles/stuProf00001/drawer',
      headers: authHeaders('accTeacher01'),
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('TEACHER_NOTE_ACCESS_REVOKED');
    expect(accessSpy).toHaveBeenCalledTimes(1);
    expect(accessSpy.mock.calls[0].slice(0, 2)).toEqual(['accTeacher01', 'stuProf00001']);
  });

  it('wires TeacherStudentAccessAdapter by default so the teacher drawer allows with access', async () => {
    jest
      .spyOn(StudentProfileMapper.prototype, 'findById')
      .mockResolvedValue(studentProfileRecord() as never);
    jest
      .spyOn(TeacherStudentAccessAdapter.prototype, 'hasActiveStudentAccess')
      .mockResolvedValueOnce(true);

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/teacher/student-profiles/stuProf00001/drawer',
      headers: authHeaders('accTeacher01'),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.profile.id).toBe('stuProf00001');
  });

  it('wires StaffRoleInvalidationAdapter by default into MonitorService resignation', async () => {
    jest
      .spyOn(MonitorService.prototype as unknown as {
        runTx: (fn: (client: unknown) => Promise<unknown>) => Promise<unknown>;
      }, 'runTx')
      .mockImplementation(async (fn) => fn({}));
    jest.spyOn(MonitorProfileMapper.prototype, 'findByIdForUpdate').mockResolvedValue({
      id: 'monProf00001',
      accountId: 'accMonitorTarget',
      status: 'ACTIVE',
      displayName: 'Monitor A',
    } as never);
    jest
      .spyOn(StaffLifecycleGuardAdapter.prototype, 'hasBlockingAssetsForMonitorResign')
      .mockResolvedValue(false);
    jest.spyOn(MonitorProfileMapper.prototype, 'update').mockResolvedValue({
      id: 'monProf00001',
      accountId: 'accMonitorTarget',
      status: 'RESIGNED',
      displayName: 'Monitor A',
    } as never);
    jest.spyOn(StaffStatusLogMapper.prototype, 'append').mockResolvedValue({} as never);
    jest.spyOn(AuditLogMapper.prototype, 'append').mockResolvedValue({} as never);
    const invalidationSpy = jest
      .spyOn(StaffRoleInvalidationAdapter.prototype, 'invalidateAccounts')
      .mockResolvedValue(undefined);

    const res = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/admin/monitors/monProf00001/resign',
      headers: authHeaders('accAdmin0001'),
    });

    expect(res.statusCode).toBe(200);
    expect(invalidationSpy).toHaveBeenCalledWith(['accMonitorTarget']);
  });
});
