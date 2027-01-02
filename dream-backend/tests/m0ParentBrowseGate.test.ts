/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  AvailabilityBoardService,
  CalendarGridService,
  CourseOrderMapper,
  FileStorageService,
  IdentityContextService,
  MonitorProfileMapper,
  NotificationCenterService,
  ParentBrowseGateService,
  ParentOpenClassService,
  StudentProfileService,
  SubstitutionService,
  TeacherProfileMapper,
  TeacherService,
  WorkspaceHomeService,
  type CalendarWeekGridDto,
  type MeContextDto,
  type MonitorProfileRecord,
  type ParentBrowseAccessDto,
  type RoleResolutionSnapshot,
  type TeacherProfileRecord,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { createDreamFileAccessGuard } from '../src/adapters/fileAccessGuard.adapter.js';
import { resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

const LOCKED_ACCESS: ParentBrowseAccessDto = {
  canBrowse: false,
  unlockSource: 'LOCKED',
  monitorContact: {
    monitorProfileId: 'mon_assoc_01',
    monitorDisplayName: 'Assoc Monitor',
    monitorWechatQrKey: 'private/dream/monitors/qr/assoc.webp',
  },
};

const UNLOCKED_PAID_ACCESS: ParentBrowseAccessDto = {
  canBrowse: true,
  unlockSource: 'PAID_ONE_ON_ONE_ORDER',
  monitorContact: null,
};

const STAFF_EXEMPT_ACCESS: ParentBrowseAccessDto = {
  canBrowse: true,
  unlockSource: 'STAFF_EXEMPT',
  monitorContact: null,
};

function makeSnapshot(
  accountId: string,
  effectiveRoles: RoleResolutionSnapshot['effectiveRoles'],
  extras: Partial<RoleResolutionSnapshot> = {}
): RoleResolutionSnapshot {
  return {
    accountId,
    primaryRole: effectiveRoles[0],
    effectiveRoles,
    adminAccount: null,
    monitorProfile: null,
    teacherProfile: null,
    ...extras,
  };
}

function makeMonitorRecord(
  id: string,
  accountId: string,
  wechatQrKey: string,
  status: MonitorProfileRecord['status'] = 'ACTIVE'
): MonitorProfileRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id,
    accountId,
    displayName: `Monitor ${id}`,
    wechatQrKey,
    status,
    resignAt: null,
    createdAt: now,
    updatedAt: now,
  } as unknown as MonitorProfileRecord;
}

function makeTeacherRecord(
  id: string,
  accountId: string,
  monitorProfileId: string | null,
  status: TeacherProfileRecord['status'] = 'ACTIVE'
): TeacherProfileRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id,
    accountId,
    monitorProfileId,
    displayName: `Teacher ${id}`,
    shortName: `T-${id.slice(-3)}`,
    status,
    priceTierId: 'tier_0000001',
    nextCyclePriceTierId: null,
    nextCyclePriceEffectiveAt: null,
    bioZh: null,
    bioEn: null,
    photoKey: null,
    galleryPhotos: [],
    introVideoKey: null,
    classinQrKey: null,
    tags: [],
    resignAt: null,
    createdAt: now,
    updatedAt: now,
  } as unknown as TeacherProfileRecord;
}

describe('M0-T7 Parent Browse Gate Integration Tests', () => {
  let app: FastifyInstance;
  let accessByAccount: Map<string, ParentBrowseAccessDto>;
  let snapshots: Map<string, RoleResolutionSnapshot>;
  let mockIdentityService: IdentityContextService;
  let mockGateService: ParentBrowseGateService;
  let mockParentOpenClassService: ParentOpenClassService;
  let mockTeacherService: TeacherService;
  let mockCalendarGridService: CalendarGridService;
  let mockAvailabilityBoardService: AvailabilityBoardService;
  let mockSubstitutionService: SubstitutionService;
  let mockStudentProfileService: StudentProfileService;
  let mockWorkspaceHomeService: WorkspaceHomeService;
  let mockCourseOrderMapper: jest.Mocked<CourseOrderMapper>;
  let mockNotificationCenterService: NotificationCenterService;
  let mockFileStorageService: FileStorageService;
  let mockMonitorProfileMapper: jest.Mocked<MonitorProfileMapper>;
  let mockTeacherProfileMapper: jest.Mocked<TeacherProfileMapper>;

  const lockedParent = makeSnapshot('acc_par_lock', ['parent']);
  const unlockedParent = makeSnapshot('acc_par_open', ['parent']);
  const unlockedZeroChildParent = makeSnapshot('acc_par_0kid', ['parent']);
  const activeAdmin = makeSnapshot('acc_adm_0001', ['admin', 'parent'], {
    adminAccount: { id: 'adm_00000001', displayName: 'Admin', isPermanentPrimary: true },
  });
  const activeMonitor = makeSnapshot('acc_mon_0001', ['monitor', 'parent'], {
    monitorProfile: { id: 'mon_assoc_01', displayName: 'Assoc Monitor', status: 'ACTIVE' },
  });
  const pureTeacher = makeSnapshot('acc_tch_0001', ['teacher'], {
    teacherProfile: { id: 'tch_00000001', displayName: 'Teacher Self', status: 'ACTIVE' },
  });

  const sampleGrid: CalendarWeekGridDto = {
    viewType: 'TEACHER',
    targetId: 'tch_00000001',
    cycleOffset: 0,
    weekIndex: 1,
    weekStartDate: '2026-12-07',
    weekEndDate: '2026-12-13',
    days: [],
    timeSlots: [],
    cells: {},
  } as unknown as CalendarWeekGridDto;

  function headersFor(snapshot: RoleResolutionSnapshot) {
    return {
      authorization: 'Bearer mock-access-token',
      'x-account-id': snapshot.accountId,
      'x-roles': snapshot.effectiveRoles.join(','),
    };
  }

  beforeEach(async () => {
    resetConfigCache();
    resetIdentityContextService();

    snapshots = new Map<string, RoleResolutionSnapshot>([
      [lockedParent.accountId, lockedParent],
      [unlockedParent.accountId, unlockedParent],
      [unlockedZeroChildParent.accountId, unlockedZeroChildParent],
      [activeAdmin.accountId, activeAdmin],
      [activeMonitor.accountId, activeMonitor],
      [pureTeacher.accountId, pureTeacher],
    ]);

    accessByAccount = new Map<string, ParentBrowseAccessDto>([
      [lockedParent.accountId, LOCKED_ACCESS],
      [unlockedParent.accountId, UNLOCKED_PAID_ACCESS],
      [unlockedZeroChildParent.accountId, UNLOCKED_PAID_ACCESS],
      [activeAdmin.accountId, STAFF_EXEMPT_ACCESS],
      [activeMonitor.accountId, STAFF_EXEMPT_ACCESS],
      [pureTeacher.accountId, { canBrowse: false, unlockSource: 'LOCKED', monitorContact: null }],
    ]);

    mockGateService = new ParentBrowseGateService();
    jest.spyOn(mockGateService, 'resolveBrowseAccess').mockImplementation(async (input) => {
      if (input.effectiveRoles.includes('admin') || input.effectiveRoles.includes('monitor')) {
        return STAFF_EXEMPT_ACCESS;
      }
      const access = accessByAccount.get(input.accountId) ?? {
        canBrowse: false,
        unlockSource: 'LOCKED',
        monitorContact: null,
      };
      if (!input.includeMonitorContact) {
        return { ...access, monitorContact: null };
      }
      return access;
    });
    jest.spyOn(mockGateService, 'assertCanBrowse').mockImplementation(async (input) => {
      const access = await mockGateService.resolveBrowseAccess({
        accountId: input.accountId,
        effectiveRoles: input.effectiveRoles,
        includeMonitorContact: false,
      });
      if (!access.canBrowse) {
        throw new ApiError(
          'Parent browse access requires a completed first purchase, historical lesson schedule, or group class enrollment',
          403,
          'PARENT_BROWSE_LOCKED'
        );
      }
      return access;
    });

    mockIdentityService = new IdentityContextService({
      parentBrowseGateService: mockGateService,
    });
    jest
      .spyOn(mockIdentityService, 'resolveRolesFromCache')
      .mockImplementation(async (accountId) => snapshots.get(accountId) ?? lockedParent);
    jest
      .spyOn(mockIdentityService, 'resolveContext')
      .mockImplementation(async (accountId, _email) => {
        const snapshot = snapshots.get(accountId) ?? lockedParent;
        const parentBrowseAccess = await mockGateService.resolveBrowseAccess({
          accountId,
          effectiveRoles: snapshot.effectiveRoles,
          includeMonitorContact: true,
        });
        return {
          ...snapshot,
          emailMasked: 'u***@topee.top',
          nickname: 'Test User',
          studentProfiles: [],
          preferences: { locale: 'zh-CN', timezone: 'Asia/Shanghai' },
          parentBrowseAccess,
        } satisfies MeContextDto;
      });

    mockTeacherService = new TeacherService();
    jest.spyOn(mockTeacherService, 'getPublicList').mockResolvedValue([]);
    jest
      .spyOn(mockTeacherService, 'getClassinQrKeyForParent')
      .mockResolvedValue({ key: 'private/dream/teachers/qr/t1.webp' });

    mockParentOpenClassService = new ParentOpenClassService();
    jest
      .spyOn(mockParentOpenClassService, 'listOpenClassesForParent')
      .mockImplementation(async (accountId) => {
        if (accountId === unlockedZeroChildParent.accountId) {
          throw new ApiError(
            'At least one active formal student profile is required',
            403,
            'FORMAL_STUDENT_REQUIRED'
          );
        }
        return { children: [{ id: 'stu_00000001', nickname: 'Kid' }], items: [] };
      });
    jest
      .spyOn(mockParentOpenClassService, 'getOpenClassContactForParent')
      .mockResolvedValue({
        classId: 'cls_00000001',
        className: 'Open Class',
        shortName: 'OC-1',
        monitorProfileId: 'mon_assoc_01',
        monitorDisplayName: 'Assoc Monitor',
        hasMonitorWechatQr: true,
        monitorWechatQrKey: 'private/dream/monitors/qr/assoc.webp',
      });

    mockCalendarGridService = new CalendarGridService();
    jest.spyOn(mockCalendarGridService, 'getTeacherWeekGrid').mockResolvedValue(sampleGrid);
    jest.spyOn(mockCalendarGridService, 'getStudentWeekGrid').mockResolvedValue(sampleGrid);

    mockAvailabilityBoardService = new AvailabilityBoardService();
    jest
      .spyOn(mockAvailabilityBoardService, 'getAvailabilityBoard')
      .mockResolvedValue({ teachers: [], dateFrom: '2026-12-07', dateTo: '2026-12-13' } as never);
    jest
      .spyOn(mockAvailabilityBoardService, 'getAvailabilityContexts')
      .mockResolvedValue({ students: [], classes: [] } as never);

    mockSubstitutionService = new SubstitutionService();
    jest.spyOn(mockSubstitutionService, 'findCandidateTeachers').mockResolvedValue({
      candidates: [],
      unavailableCandidates: [],
      requiresHighTierWarning: false,
    });

    mockStudentProfileService = new StudentProfileService();
    jest.spyOn(mockStudentProfileService, 'listByRole').mockResolvedValue([]);

    mockWorkspaceHomeService = new WorkspaceHomeService();
    jest
      .spyOn(mockWorkspaceHomeService, 'getParentHomeFeed')
      .mockResolvedValue({} as never);
    jest
      .spyOn(mockWorkspaceHomeService, 'getParentAssetsAndBills')
      .mockResolvedValue({} as never);

    mockCourseOrderMapper = {
      listByFilter: jest.fn().mockResolvedValue([]),
      listPageByFilter: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    } as unknown as jest.Mocked<CourseOrderMapper>;

    mockNotificationCenterService = new NotificationCenterService();
    jest
      .spyOn(mockNotificationCenterService, 'getInbox')
      .mockResolvedValue({ items: [], unreadCount: 0, nextCursor: null } as never);

    mockFileStorageService = {
      createPrivateReadUrl: jest.fn().mockResolvedValue({
        readUrl: 'https://signed.example.com/private/qr.webp',
        expiresInSeconds: 300,
      }),
    } as unknown as FileStorageService;

    const assocMonitor = makeMonitorRecord(
      'mon_assoc_01',
      'acc_mon_0001',
      'private/dream/monitors/qr/assoc.webp'
    );
    const otherMonitor = makeMonitorRecord(
      'mon_other_02',
      'acc_mon_0002',
      'private/dream/monitors/qr/other.webp'
    );
    const directTeacher = makeTeacherRecord('tch_00000001', 'acc_tch_0001', 'mon_assoc_01');

    mockMonitorProfileMapper = {
      findById: jest.fn(async (id: string) => {
        if (id === assocMonitor.id) return assocMonitor;
        if (id === otherMonitor.id) return otherMonitor;
        return null;
      }),
    } as unknown as jest.Mocked<MonitorProfileMapper>;

    mockTeacherProfileMapper = {
      findById: jest.fn(async (id: string) => {
        if (id === directTeacher.id) return directTeacher;
        return null;
      }),
    } as unknown as jest.Mocked<TeacherProfileMapper>;

    const fileAccessGuard = createDreamFileAccessGuard({
      identityService: mockIdentityService,
      parentBrowseGateService: mockGateService,
      monitorProfileMapper: mockMonitorProfileMapper,
      teacherProfileMapper: mockTeacherProfileMapper,
    });

    app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: mockIdentityService,
      parentBrowseGateService: mockGateService,
      teacherService: mockTeacherService,
      parentOpenClassService: mockParentOpenClassService,
      calendarGridService: mockCalendarGridService,
      availabilityBoardService: mockAvailabilityBoardService,
      substitutionService: mockSubstitutionService,
      studentProfileService: mockStudentProfileService,
      workspaceHomeService: mockWorkspaceHomeService,
      courseOrderMapper: mockCourseOrderMapper,
      notificationCenterService: mockNotificationCenterService,
      fileStorageService: mockFileStorageService,
      fileAccessGuard,
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    resetIdentityContextService();
    resetConfigCache();
    jest.restoreAllMocks();
  });

  it('1. returns accurate parentBrowseAccess on GET /me/context', async () => {
    const lockedRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/context',
      headers: headersFor(lockedParent),
    });
    expect(lockedRes.statusCode).toBe(200);
    expect(lockedRes.json().data.parentBrowseAccess).toEqual(LOCKED_ACCESS);

    const unlockedRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/context',
      headers: headersFor(unlockedParent),
    });
    expect(unlockedRes.statusCode).toBe(200);
    expect(unlockedRes.json().data.parentBrowseAccess).toEqual(UNLOCKED_PAID_ACCESS);

    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/me/context',
      headers: headersFor(activeAdmin),
    });
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.json().data.parentBrowseAccess).toEqual(STAFF_EXEMPT_ACCESS);
  });

  it('2. blocks locked parent with 403 PARENT_BROWSE_LOCKED on all 8 protected endpoints', async () => {
    const protectedUrls = [
      '/api/dream/v1/teachers/public',
      '/api/dream/v1/teachers/tch_00000001/classin-qr-key',
      '/api/dream/v1/parent/open-classes',
      '/api/dream/v1/parent/open-classes/cls_00000001/contact',
      '/api/dream/v1/scheduling/availability-board',
      '/api/dream/v1/scheduling/availability-contexts',
      '/api/dream/v1/substitution/candidates?timeslotIds=ts_000000001',
      '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001',
    ];

    for (const url of protectedUrls) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: headersFor(lockedParent),
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'PARENT_BROWSE_LOCKED' });
    }

    expect(mockTeacherService.getPublicList).not.toHaveBeenCalled();
    expect(mockTeacherService.getClassinQrKeyForParent).not.toHaveBeenCalled();
    expect(mockParentOpenClassService.listOpenClassesForParent).not.toHaveBeenCalled();
    expect(mockParentOpenClassService.getOpenClassContactForParent).not.toHaveBeenCalled();
    expect(mockAvailabilityBoardService.getAvailabilityBoard).not.toHaveBeenCalled();
    expect(mockAvailabilityBoardService.getAvailabilityContexts).not.toHaveBeenCalled();
    expect(mockSubstitutionService.findCandidateTeachers).not.toHaveBeenCalled();
    expect(mockCalendarGridService.getTeacherWeekGrid).not.toHaveBeenCalled();
  });

  it('3. enforces assertMonitorQrAccess scoping for locked vs associated vs unlocked callers', async () => {
    // Locked parent reading UNRELATED monitor QR -> 403 FORBIDDEN_FILE_ACCESS
    const unrelatedRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/files/read-url',
      headers: headersFor(lockedParent),
      payload: {
        resourceType: 'monitor_wechat_qr',
        resourceId: 'mon_other_02',
        key: 'private/dream/monitors/qr/other.webp',
      },
    });
    expect(unrelatedRes.statusCode).toBe(403);
    expect(unrelatedRes.json()).toMatchObject({ code: 'FORBIDDEN_FILE_ACCESS' });

    // Locked parent reading ASSOCIATED monitor QR -> 200
    const assocRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/files/read-url',
      headers: headersFor(lockedParent),
      payload: {
        resourceType: 'monitor_wechat_qr',
        resourceId: 'mon_assoc_01',
        key: 'private/dream/monitors/qr/assoc.webp',
      },
    });
    expect(assocRes.statusCode).toBe(200);

    // Unlocked parent reading ANY active monitor QR -> 200
    const unlockedRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/files/read-url',
      headers: headersFor(unlockedParent),
      payload: {
        resourceType: 'monitor_wechat_qr',
        resourceId: 'mon_other_02',
        key: 'private/dream/monitors/qr/other.webp',
      },
    });
    expect(unlockedRes.statusCode).toBe(200);

    // Admin, own monitor, direct active teacher -> 200
    for (const actor of [activeAdmin, activeMonitor, pureTeacher]) {
      const staffRes = await app.inject({
        method: 'POST',
        url: '/api/dream/v1/files/read-url',
        headers: headersFor(actor),
        payload: {
          resourceType: 'monitor_wechat_qr',
          resourceId: 'mon_assoc_01',
          key: 'private/dream/monitors/qr/assoc.webp',
        },
      });
      expect(staffRes.statusCode).toBe(200);
    }
  });

  it('4. allows locked parent to access non-gated endpoints', async () => {
    const openUrls = [
      '/api/dream/v1/me/context',
      '/api/dream/v1/parent/student-profiles',
      '/api/dream/v1/parent/home-feed',
      '/api/dream/v1/parent/assets-and-bills',
      '/api/dream/v1/orders',
      '/api/dream/v1/calendar/student-week?studentProfileId=stu_00000001',
      '/api/dream/v1/notifications',
    ];

    for (const url of openUrls) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: headersFor(lockedParent),
      });
      expect(res.statusCode).toBe(200);
    }
  });

  it('5. layers PARENT_BROWSE_LOCKED before FORMAL_STUDENT_REQUIRED on /parent/open-classes', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/parent/open-classes',
      headers: headersFor(unlockedZeroChildParent),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'FORMAL_STUDENT_REQUIRED' });
    expect(mockParentOpenClassService.listOpenClassesForParent).toHaveBeenCalledWith(
      unlockedZeroChildParent.accountId
    );
  });

  it('6. exempts active admin and active monitor across protected endpoints', async () => {
    const urls = [
      '/api/dream/v1/teachers/public',
      '/api/dream/v1/parent/open-classes',
      '/api/dream/v1/scheduling/availability-board',
      '/api/dream/v1/scheduling/availability-contexts',
      '/api/dream/v1/substitution/candidates?timeslotIds=ts_000000001',
      '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001',
    ];

    for (const staff of [activeAdmin, activeMonitor]) {
      for (const url of urls) {
        const res = await app.inject({
          method: 'GET',
          url,
          headers: headersFor(staff),
        });
        expect(res.statusCode).toBe(200);
      }
    }
  });

  it('7. blocks pure teacher on /teachers/public and keeps L0 isolation on /calendar/teacher-week', async () => {
    const publicRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/teachers/public',
      headers: headersFor(pureTeacher),
    });
    expect(publicRes.statusCode).toBe(403);
    expect(publicRes.json()).toMatchObject({ code: 'PARENT_BROWSE_LOCKED' });

    const ownWeekRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001',
      headers: headersFor(pureTeacher),
    });
    expect(ownWeekRes.statusCode).toBe(200);

    const otherWeekRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_other_99',
      headers: headersFor(pureTeacher),
    });
    expect(otherWeekRes.statusCode).toBe(403);
    expect(otherWeekRes.json()).toMatchObject({ code: 'FORBIDDEN' });
  });
});
