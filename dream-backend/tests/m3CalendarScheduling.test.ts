/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  CalendarGridService,
  IdentityContextService,
  SchedulingEngineService,
  SlotOverrideMapper,
  SlotOverrideService,
  StudentProfileMapper,
  TeacherProfileMapper,
  TeacherScheduleQueryPort,
  TeacherSlotOccupancyMapper,
  TeacherWeeklyTemplateMapper,
  TimeslotMapper,
  type CalendarWeekGridDto,
  type RoleResolutionSnapshot,
  type TodayDispatchDto,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import { resetIdentityContextService } from '../src/middlewares/auth.middleware.js';

function createMockIdentityService(snapshot: RoleResolutionSnapshot): IdentityContextService {
  const service = new IdentityContextService();
  jest.spyOn(service, 'resolveRolesFromCache').mockResolvedValue(snapshot);
  return service;
}

function makeSampleGrid(): CalendarWeekGridDto {
  return {
    weekStartDate: '2026-12-07',
    weekEndDate: '2026-12-13',
    cycleIndex: 0,
    weekInCycle: 1,
    minTimeSlot: '08:00',
    maxTimeSlot: '21:00',
    visibleTimeSlots: ['08:00', '08:30'],
    foldedGaps: [],
    days: [
      {
        lessonDate: '2026-12-07',
        weekday: 1,
        cells: {},
      },
    ],
    pendingPriceSchedule: null,
    resignationDate: null,
  };
}

function makeSampleDispatch(): TodayDispatchDto {
  return {
    lessonDate: '2026-12-07',
    dayOffset: 0,
    isReadOnlyHistory: false,
    viewMode: 'TEACHER',
    anomalies: [
      {
        timeslotId: 'ts_anom_0001',
        lessonDate: '2026-12-07',
        slotStartAt: '09:00',
        slotEndAt: '09:30',
        lessonStartAt: null,
        lessonEndAt: null,
        slotKind: 'ONE_ON_ONE',
        status: 'SCHEDULED',
        leaveState: 'PENDING_REASSIGN',
        originalTeacherId: 'tch_00000001',
        currentTeacherId: 'tch_00000001',
        studentProfileId: 'stu_00000001',
        classId: null,
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Alpha',
        anomalyType: 'PENDING_REASSIGN',
      },
    ],
    items: [
      {
        timeslotId: 'ts_anom_0001',
        lessonDate: '2026-12-07',
        slotStartAt: '09:00',
        slotEndAt: '09:30',
        lessonStartAt: null,
        lessonEndAt: null,
        slotKind: 'ONE_ON_ONE',
        status: 'SCHEDULED',
        leaveState: 'PENDING_REASSIGN',
        originalTeacherId: 'tch_00000001',
        currentTeacherId: 'tch_00000001',
        studentProfileId: 'stu_00000001',
        classId: null,
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Alpha',
        anomalyType: 'PENDING_REASSIGN',
      },
      {
        timeslotId: 'ts_norm_0002',
        lessonDate: '2026-12-07',
        slotStartAt: '10:00',
        slotEndAt: '10:30',
        lessonStartAt: null,
        lessonEndAt: null,
        slotKind: 'ONE_ON_ONE',
        status: 'SCHEDULED',
        leaveState: 'NONE',
        originalTeacherId: 'tch_00000002',
        currentTeacherId: 'tch_00000002',
        studentProfileId: 'stu_00000002',
        classId: null,
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Beta',
        anomalyType: null,
      },
    ],
  };
}

describe('M3A & M3D Calendar & Scheduling HTTP Routes', () => {
  let app: FastifyInstance | null = null;
  const originalFetch = global.fetch;

  beforeEach(() => {
    resetConfigCache();
    resetIdentityContextService();
    process.env.JWT_SECRET = 'test-jwt-secret-must-be-at-least-32-chars-long';
    process.env.DB_URL = 'postgresql://user:pass@localhost:5432/dream_test';
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ user: { id: 'acc_mon_1', banned_until: null, deleted_at: null } }),
    }) as unknown as typeof fetch;
  });

  afterEach(async () => {
    global.fetch = originalFetch;
    if (app) {
      await app.close();
      app = null;
    }
    jest.restoreAllMocks();
  });

  it('enforces teacher self-view on GET /calendar/teacher-week and allows monitor', async () => {
    const calendarGridService = new CalendarGridService();
    jest.spyOn(calendarGridService, 'getTeacherWeekGrid').mockImplementation(async (params, actor) => {
      if (actor.role === 'TEACHER' && actor.teacherProfileId !== params.teacherId) {
        throw new ApiError('Teachers can only view their own calendar', 403, 'FORBIDDEN');
      }
      return makeSampleGrid();
    });

    const teacherIdentity = createMockIdentityService({
      accountId: 'acc_tch_1',
      primaryRole: 'teacher',
      effectiveRoles: ['teacher'],
      adminAccount: null,
      monitorProfile: null,
      teacherProfile: { id: 'tch_00000001', displayName: 'Teacher A', status: 'ACTIVE' },
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: teacherIdentity,
      calendarGridService,
    });

    const ownRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001&cycleOffset=0&weekIndex=1',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_tch_1',
        'x-roles': 'teacher',
      },
    });
    expect(ownRes.statusCode).toBe(200);
    expect(ownRes.json().weekStartDate).toBe('2026-12-07');

    const otherRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000002',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_tch_1',
        'x-roles': 'teacher',
      },
    });
    expect(otherRes.statusCode).toBe(403);
  });

  it('enforces parent IDOR check on GET /calendar/student-week', async () => {
    const calendarGridService = new CalendarGridService();
    jest.spyOn(calendarGridService, 'getStudentWeekGrid').mockImplementation(async (params, actor) => {
      if (actor.role === 'PARENT' && params.studentProfileId !== 'stu_owned_01') {
        throw new ApiError('Student profile does not belong to current parent', 403, 'FORBIDDEN');
      }
      return makeSampleGrid();
    });

    const parentIdentity = createMockIdentityService({
      accountId: 'acc_par_1',
      primaryRole: 'parent',
      effectiveRoles: ['parent'],
      adminAccount: null,
      monitorProfile: null,
      teacherProfile: null,
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: parentIdentity,
      calendarGridService,
    });

    const forbiddenRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/student-week?studentProfileId=stu_other_99',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_par_1',
        'x-roles': 'parent',
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/student-week?studentProfileId=stu_owned_01',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_par_1',
        'x-roles': 'parent',
      },
    });
    expect(okRes.statusCode).toBe(200);
  });

  it('supports GET /calendar/group-class-week, /calendar/today-dispatch keyword filter, and PUT /calendar/overrides', async () => {
    const calendarGridService = new CalendarGridService();
    const slotOverrideService = new SlotOverrideService();

    jest.spyOn(calendarGridService, 'getGroupClassWeekGrid').mockResolvedValue(makeSampleGrid());
    jest.spyOn(calendarGridService, 'getTodayDispatch').mockResolvedValue(makeSampleDispatch());
    jest.spyOn(slotOverrideService, 'applyAction').mockResolvedValue({
      id: 'ovr_00000001',
      teacherId: 'tch_00000001',
      lessonDate: '2026-12-08',
      slotStartAt: '09:00',
      slotEndAt: '09:30',
      lessonStartAt: new Date('2026-12-08T01:00:00.000Z'),
      lessonEndAt: new Date('2026-12-08T01:30:00.000Z'),
      overrideType: 'TEMP_OPEN',
      sourceBefore: null,
      reason: 'Extra slot',
      createdBy: 'acc_mon_1',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const monitorIdentity = createMockIdentityService({
      accountId: 'acc_mon_1',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor'],
      adminAccount: null,
      monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
      teacherProfile: null,
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: monitorIdentity,
      calendarGridService,
      slotOverrideService,
    });

    const groupRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/group-class-week?classId=cls_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(groupRes.statusCode).toBe(200);

    const dispatchRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/today-dispatch?dayOffset=0&viewMode=TEACHER&keyword=Alpha',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(dispatchRes.statusCode).toBe(200);
    expect(dispatchRes.json().items).toHaveLength(1);
    expect(dispatchRes.json().items[0].timeslotId).toBe('ts_anom_0001');

    const badOffsetRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/today-dispatch?dayOffset=-2',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(badOffsetRes.statusCode).toBe(400);

    const overrideRes = await app.inject({
      method: 'PUT',
      url: '/api/dream/v1/calendar/overrides',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        teacherId: 'tch_00000001',
        lessonDate: '2026-12-08',
        slotStartAt: '09:00',
        action: 'OPEN',
        reason: 'Extra slot',
      },
    });
    expect(overrideRes.statusCode).toBe(200);
    expect(overrideRes.json().override.overrideType).toBe('TEMP_OPEN');
  });

  it('serves availability-board, batches, quick-book-and-order, and unschedule', async () => {
    const schedulingEngineService = new SchedulingEngineService();
    const teacherProfileMapper = new TeacherProfileMapper();
    const teacherWeeklyTemplateMapper = new TeacherWeeklyTemplateMapper();
    const slotOverrideMapper = new SlotOverrideMapper();
    const teacherSlotOccupancyMapper = new TeacherSlotOccupancyMapper();
    const timeslotMapper = new TimeslotMapper();
    const studentProfileMapper = new StudentProfileMapper();

    jest.spyOn(teacherProfileMapper, 'findAllWithDetails').mockResolvedValue([
      {
        id: 'tch_00000001',
        accountId: 'acc_tch_1',
        displayName: 'Teacher Alice',
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Alpha',
        priceTierId: 'tier_18',
        pricePoints: 18,
        status: 'ACTIVE',
        resignationDate: null,
        resignationReason: null,
        editVersion: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ] as never);

    jest.spyOn(teacherWeeklyTemplateMapper, 'findByTeacherId').mockResolvedValue({
      id: 'tpl_1',
      teacherProfileId: 'tch_00000001',
      slotsByDay: {
        '1': ['09:00', '09:30'],
        '2': [],
        '3': [],
        '4': [],
        '5': [],
        '6': [],
        '7': [],
      },
      version: 0,
      updatedBy: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    jest.spyOn(slotOverrideMapper, 'findByTeacherInRange').mockResolvedValue([]);
    jest.spyOn(teacherSlotOccupancyMapper, 'findByTeacherInRange').mockResolvedValue([]);
    jest.spyOn(timeslotMapper, 'findTeacherLessonsInRange').mockResolvedValue([]);
    jest.spyOn(studentProfileMapper, 'isOwnedByAccount').mockResolvedValue(true);

    jest.spyOn(schedulingEngineService, 'submitBatch').mockResolvedValue({
      batchId: 'bat_00000001',
      scheduledCount: 1,
      remainingUnscheduledCount: 3,
      slotIds: ['ts_000000001'],
      replacedRenewalOrderId: null,
      idempotent: false,
    });
    jest.spyOn(schedulingEngineService, 'quickBookWithTempOrder').mockResolvedValue({
      orderId: 'ord_00000001',
      batchId: 'bat_00000002',
      slotIds: ['ts_000000002'],
      priceTierPoints: 18,
      crossGroup: false,
      idempotent: false,
    });
    jest.spyOn(schedulingEngineService, 'unscheduleTimeslot').mockResolvedValue({
      id: 'ts_000000002',
      status: 'UNSCHEDULED',
    } as never);

    const monitorIdentity = createMockIdentityService({
      accountId: 'acc_mon_1',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor'],
      adminAccount: null,
      monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
      teacherProfile: null,
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: monitorIdentity,
      schedulingEngineService,
      teacherProfileMapper,
      teacherWeeklyTemplateMapper,
      slotOverrideMapper,
      teacherSlotOccupancyMapper,
      timeslotMapper,
      studentProfileMapper,
    });

    const boardRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/availability-board?dateFrom=2026-12-07&dateTo=2026-12-07&mode=TEMP',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(boardRes.statusCode).toBe(200);
    expect(boardRes.json().teachers).toHaveLength(1);
    expect(boardRes.json().teachers[0].openSlotCount).toBe(2);
    expect(boardRes.json().teachers[0].availableByDate['2026-12-07']).toEqual(['09:00', '09:30']);

    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/batches',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        mode: 'TEMP_1V1',
        teacherId: 'tch_00000001',
        studentProfileId: 'stu_00000001',
        slots: [{ lessonDate: '2026-12-07', slotStartAt: '09:00' }],
      },
    });
    expect(batchRes.statusCode).toBe(201);
    expect(batchRes.json().batchId).toBe('bat_00000001');

    const missingIdempRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/quick-book-and-order',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        studentProfileId: 'stu_00000001',
        teacherId: 'tch_00000001',
        lessonDate: '2026-12-07',
        slotStartAt: '09:00',
        count: 1,
      },
    });
    expect(missingIdempRes.statusCode).toBe(400);

    const quickBookRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/quick-book-and-order',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        studentProfileId: 'stu_00000001',
        teacherId: 'tch_00000001',
        lessonDate: '2026-12-07',
        slotStartAt: '09:00',
        count: 1,
        idempotencyKey: 'qb_acc_mon_1_20261207_0900',
      },
    });
    expect(quickBookRes.statusCode).toBe(201);
    expect(quickBookRes.json().orderId).toBe('ord_00000001');

    const unscheduleRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/scheduling/timeslots/ts_000000002/unschedule',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(unscheduleRes.statusCode).toBe(200);
    expect(unscheduleRes.json().timeslot.status).toBe('UNSCHEDULED');
  });

  it('wires teacherScheduleQueryPort into default CalendarGridService and SlotOverrideService when omitted', async () => {
    const teacherScheduleQueryPort: TeacherScheduleQueryPort = {
      getScheduleContext: jest.fn().mockResolvedValue({
        teacherId: 'tch_00000001',
        monitorProfileId: 'mon_00000001',
        status: 'ACTIVE',
        resignationDate: '2026-12-08',
        currentPriceTierId: 'tier_18',
        currentPricePoints: 18,
        pendingPriceSchedule: null,
        weeklyTemplate: {
          '1': ['10:00'],
          '2': [],
          '3': [],
          '4': [],
          '5': [],
          '6': [],
          '7': [],
        },
      }),
    };

    const monitorIdentity = createMockIdentityService({
      accountId: 'acc_mon_1',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor'],
      adminAccount: null,
      monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
      teacherProfile: null,
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService: monitorIdentity,
      teacherScheduleQueryPort,
    });

    // SlotOverrideService should block override on or after resignationDate from teacherScheduleQueryPort
    const res = await app.inject({
      method: 'PUT',
      url: '/api/dream/v1/calendar/overrides',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
      payload: {
        teacherId: 'tch_00000001',
        lessonDate: '2099-12-08',
        slotStartAt: '09:00',
        action: 'OPEN',
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('TEACHER_RESIGNATION_BLOCKED');
    expect(teacherScheduleQueryPort.getScheduleContext).toHaveBeenCalledWith('tch_00000001');
  });

  it('serves GET /scheduling/student-candidates with Zod validation, role guard, and candidate DTOs', async () => {
    const schedulingEngineService = new SchedulingEngineService();
    const searchSpy = jest
      .spyOn(schedulingEngineService, 'searchStudentCandidates')
      .mockResolvedValue({
        items: [
          {
            id: 'stu_00000002',
            nickname: 'Marcus99',
            status: 'ACTIVE',
            availableLessonCount: 4,
            hasSlotConflict: true,
          },
        ],
      });

    const identityService = new IdentityContextService();
    jest.spyOn(identityService, 'resolveRolesFromCache').mockImplementation(async (accountId) => {
      if (accountId === 'acc_mon_1') {
        return {
          accountId,
          primaryRole: 'monitor',
          effectiveRoles: ['monitor'],
          adminAccount: null,
          monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
          teacherProfile: null,
        };
      }
      if (accountId === 'acc_tch_1') {
        return {
          accountId,
          primaryRole: 'teacher',
          effectiveRoles: ['teacher'],
          adminAccount: null,
          monitorProfile: null,
          teacherProfile: { id: 'tch_00000001', displayName: 'Teacher A', status: 'ACTIVE' },
        };
      }
      return {
        accountId,
        primaryRole: 'parent',
        effectiveRoles: ['parent'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: null,
      };
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService,
      schedulingEngineService,
    });

    const badQueryRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/student-candidates?q=ab&lessonDate=2026-12-08&slotStartAt=18:00&count=1',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(badQueryRes.statusCode).toBe(400);

    for (const [accountId, role] of [
      ['acc_par_1', 'parent'],
      ['acc_tch_1', 'teacher'],
    ] as const) {
      const forbiddenRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/scheduling/student-candidates?q=Mar&lessonDate=2026-12-08&slotStartAt=18:00&count=2',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': accountId,
          'x-roles': role,
        },
      });
      expect(forbiddenRes.statusCode).toBe(403);
    }

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/student-candidates?q=Mar&lessonDate=2026-12-08&slotStartAt=18:00&count=2',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().data).toEqual({
      items: [
        {
          id: 'stu_00000002',
          nickname: 'Marcus99',
          status: 'ACTIVE',
          availableLessonCount: 4,
          hasSlotConflict: true,
        },
      ],
    });
    expect(searchSpy).toHaveBeenCalledWith(
      {
        q: 'Mar',
        lessonDate: '2026-12-08',
        slotStartAt: '18:00',
        count: 2,
      },
      {
        accountId: 'acc_mon_1',
        role: 'MONITOR',
        isPermanentMasterAdmin: false,
        monitorProfileId: 'mon_00000001',
        teacherProfileId: null,
      }
    );
  });
});
