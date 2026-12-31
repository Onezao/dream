/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  AvailabilityBoardService,
  CalendarGridService,
  ClassMapper,
  IdentityContextService,
  ParentBrowseGateService,
  SchedulingEngineService,
  SlotOverrideMapper,
  SlotOverrideService,
  StudentProfileMapper,
  TeacherPriceScheduleMapper,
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
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

function createAllowBrowseGateService(): ParentBrowseGateService {
  const service = new ParentBrowseGateService();
  jest.spyOn(service, 'assertCanBrowse').mockResolvedValue({
    canBrowse: true,
    unlockSource: 'PAID_ONE_ON_ONE_ORDER',
    monitorContact: null,
  });
  return service;
}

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
    serverNowMs: Date.parse('2026-12-07T02:00:00.000Z'),
  };
}

function makeSampleDispatch(): TodayDispatchDto {
  return {
    lessonDate: '2026-12-07',
    dayOffset: 0,
    isReadOnlyHistory: false,
    viewMode: 'TEACHER',
    serverNowUtc8: '2026-12-07T10:00:00+08:00',
    serverNowHm: '10:00',
    serverNowMs: Date.parse('2026-12-07T02:00:00.000Z'),
    scope: 'MANAGED',
    visibleTimeSlots: ['09:00', '09:30', '10:00', '10:30'],
    teachers: [
      {
        teacherId: 'tch_00000001',
        displayName: 'Teacher Alice',
        shortName: 'Teacher',
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Alpha',
        priceTierPoints: 18,
        weeklyBookedCount: 2,
        isManagedByActor: true,
        abnormalCount: 1,
        earliestAbnormalSlot: '09:00',
        cells: {
          '09:00': {
            lessonDate: '2026-12-07',
            slotStartAt: '09:00',
            slotEndAt: '09:30',
            color: 'RED_LEAVE_PENDING',
            spanRows: 1,
            timeslotId: 'ts_anom_0001',
            originalTeacherId: 'tch_00000001',
            originalTeacherName: 'Teacher Alice',
            studentProfileId: 'stu_00000001',
            studentNickname: 'Leo99',
            monitorProfileId: 'mon_00000001',
            monitorDisplayName: 'Monitor Alpha',
            anomalyType: 'PENDING_REASSIGN',
          },
        },
      },
      {
        teacherId: 'tch_00000002',
        displayName: 'Teacher Bob',
        shortName: 'Bob',
        monitorProfileId: 'mon_00000002',
        monitorDisplayName: 'Monitor Beta',
        priceTierPoints: 21,
        weeklyBookedCount: 1,
        isManagedByActor: false,
        abnormalCount: 0,
        earliestAbnormalSlot: null,
        cells: {
          '10:00': {
            lessonDate: '2026-12-07',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            color: 'TEAL_GROUP',
            spanRows: 2,
            timeslotId: 'ts_norm_0002',
            classId: 'cls_00000002',
            classShortName: '[G] GB2',
            className: null,
            monitorProfileId: 'mon_00000002',
            monitorDisplayName: null,
            isCrossGroupMasked: true,
          },
        },
      },
    ],
    students: [
      {
        studentProfileId: 'stu_00000001',
        nickname: 'Leo99',
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Alpha',
        abnormalCount: 1,
        earliestAbnormalSlot: '09:00',
        cells: {
          '09:00': {
            lessonDate: '2026-12-07',
            slotStartAt: '09:00',
            slotEndAt: '09:30',
            color: 'RED_LEAVE_PENDING',
            spanRows: 1,
            timeslotId: 'ts_anom_0001',
            studentProfileId: 'stu_00000001',
            studentNickname: 'Leo99',
            originalTeacherName: 'Teacher Alice',
            anomalyType: 'PENDING_REASSIGN',
          },
        },
      },
    ],
    groupClasses: [
      {
        classId: 'cls_00000001',
        shortName: 'GA1',
        name: 'Alpha Group',
        monitorProfileId: 'mon_00000001',
        monitorDisplayName: 'Monitor Alpha',
        isOwnClass: true,
        abnormalCount: 0,
        earliestAbnormalSlot: null,
        cells: {},
      },
    ],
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
        originalTeacherName: 'Teacher Alice',
        currentTeacherName: 'Teacher Alice',
        studentProfileId: 'stu_00000001',
        studentNickname: 'Leo99',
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
        originalTeacherName: 'Teacher Alice',
        currentTeacherName: 'Teacher Alice',
        studentProfileId: 'stu_00000001',
        studentNickname: 'Leo99',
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
        slotKind: 'GROUP',
        status: 'SCHEDULED',
        leaveState: 'NONE',
        originalTeacherId: 'tch_00000002',
        currentTeacherId: 'tch_00000002',
        originalTeacherName: 'Teacher Bob',
        currentTeacherName: 'Teacher Bob',
        studentProfileId: null,
        classId: 'cls_00000002',
        classShortName: '[G] GB2',
        className: null,
        monitorProfileId: 'mon_00000002',
        monitorDisplayName: null,
        isCrossGroupMasked: true,
        anomalyType: null,
      },
    ],
  };
}

describe('M3A & M3D Calendar & Scheduling HTTP Routes', () => {
  let app: FastifyInstance | null = null;

  beforeEach(() => {
    resetConfigCache();
    resetIdentityContextService();
    process.env.JWT_SECRET = 'test-jwt-secret-must-be-at-least-32-chars-long';
    process.env.DB_URL = 'postgresql://user:pass@localhost:5432/dream_test';
    setActiveAccountLookup(async (id) => ({
      id,
      email: `${id}@topee.top`,
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'ACTIVE',
    }));
  });

  afterEach(async () => {
    resetActiveAccountLookup();
    if (app) {
      await app.close();
      app = null;
    }
    jest.restoreAllMocks();
  });

  it('enforces teacher self-view on GET /calendar/teacher-week and allows monitor and parent', async () => {
    const calendarGridService = new CalendarGridService();
    jest.spyOn(calendarGridService, 'getTeacherWeekGrid').mockImplementation(async (params, actor) => {
      if (actor.role === 'TEACHER' && actor.teacherProfileId !== params.teacherId) {
        throw new ApiError('Teachers can only view their own calendar', 403, 'FORBIDDEN');
      }
      return makeSampleGrid();
    });

    const identityService = new IdentityContextService();
    jest.spyOn(identityService, 'resolveRolesFromCache').mockImplementation(async (accountId) => {
      if (accountId === 'acc_par_1') {
        return {
          accountId,
          primaryRole: 'parent',
          effectiveRoles: ['parent'],
          adminAccount: null,
          monitorProfile: null,
          teacherProfile: null,
        };
      }
      return {
        accountId,
        primaryRole: 'teacher',
        effectiveRoles: ['teacher'],
        adminAccount: null,
        monitorProfile: null,
        teacherProfile: { id: 'tch_00000001', displayName: 'Teacher A', status: 'ACTIVE' },
      };
    });

    app = await buildApp({
      skipDbInit: true,
      mountAuthPlugin: false,
      mountNotificationPlugin: false,
      identityService,
      parentBrowseGateService: createAllowBrowseGateService(),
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

    const parentRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001&cycleOffset=0&weekIndex=1',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_par_1',
        'x-roles': 'parent',
      },
    });
    expect(parentRes.statusCode).toBe(200);
    expect(parentRes.json().weekStartDate).toBe('2026-12-07');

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

  it('forwards unscheduledSummary on GET /calendar/student-week while preserving PARENT IDOR and TEACHER 403', async () => {
    const calendarGridService = new CalendarGridService({
      studentProfileMapper: {
        isOwnedByAccount: jest.fn(async (studentProfileId: string) => studentProfileId === 'stu_owned_01'),
      } as never,
      classStudentMapper: {
        listActiveClassIdsByStudent: jest.fn().mockResolvedValue([]),
      } as never,
      timeslotMapper: {
        findStudent1v1LessonsInRange: jest.fn().mockResolvedValue([]),
        findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue([]),
        listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([
          {
            priceTierPoints: 100,
            extraPrepFeePoints: 10 as const,
            holderAccountId: 'acc_mon_2',
            lessonCount: 2,
            totalPoints: 220,
          },
          {
            priceTierPoints: 80,
            extraPrepFeePoints: 0 as const,
            holderAccountId: 'acc_mon_1',
            lessonCount: 3,
            totalPoints: 240,
          },
          {
            priceTierPoints: 80,
            extraPrepFeePoints: 0 as const,
            holderAccountId: 'acc_mon_2',
            lessonCount: 1,
            totalPoints: 80,
          },
        ]),
      } as never,
      occupancyMapper: {
        findHoldsByStudentInRange: jest.fn().mockResolvedValue([]),
      } as never,
    });

    const identityService = new IdentityContextService();
    jest.spyOn(identityService, 'resolveRolesFromCache').mockImplementation(async (accountId) => {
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
      parentBrowseGateService: createAllowBrowseGateService(),
      calendarGridService,
    });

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
    expect(okRes.json().unscheduledSummary).toEqual([
      { priceTierPoints: 80, extraPrepFeePoints: 0, count: 4 },
      { priceTierPoints: 100, extraPrepFeePoints: 10, count: 2 },
    ]);

    const idorRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/student-week?studentProfileId=stu_other_99',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': 'acc_par_1',
        'x-roles': 'parent',
      },
    });
    expect(idorRes.statusCode).toBe(403);

    const teacherRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/student-week?studentProfileId=stu_owned_01',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_tch_1',
        'x-roles': 'teacher',
      },
    });
    expect(teacherRes.statusCode).toBe(403);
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
      url: '/api/dream/v1/calendar/today-dispatch?dayOffset=0&viewMode=TEACHER&scope=ALL&keyword=Leo99',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(dispatchRes.statusCode).toBe(200);
    expect(calendarGridService.getTodayDispatch).toHaveBeenCalledWith(
      { dayOffset: 0, viewMode: 'TEACHER', scope: 'ALL', onlyAnomaly: false },
      expect.objectContaining({ role: 'MONITOR', monitorProfileId: 'mon_00000001' })
    );
    expect(dispatchRes.json().items).toHaveLength(1);
    expect(dispatchRes.json().items[0].timeslotId).toBe('ts_anom_0001');
    expect(dispatchRes.json().teachers).toHaveLength(1);
    expect(dispatchRes.json().teachers[0].teacherId).toBe('tch_00000001');
    expect(dispatchRes.json().students).toHaveLength(1);
    expect(dispatchRes.json().students[0].nickname).toBe('Leo99');
    expect(dispatchRes.json().groupClasses).toHaveLength(0);

    const classKeywordRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/today-dispatch?dayOffset=0&viewMode=STUDENT_CLASS&keyword=Alpha%20Group',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(classKeywordRes.statusCode).toBe(200);
    expect(classKeywordRes.json().groupClasses).toHaveLength(1);
    expect(classKeywordRes.json().groupClasses[0].classId).toBe('cls_00000001');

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
    const teacherPriceScheduleMapper = new TeacherPriceScheduleMapper();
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
        currentPriceTierId: 'tier_18',
        priceTierPoints: 18,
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
        '2': ['09:00'],
        '3': ['09:00'],
        '4': ['09:00'],
        '5': ['09:00'],
        '6': ['09:00'],
        '7': ['09:00'],
      },
      version: 0,
      updatedBy: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    jest.spyOn(teacherPriceScheduleMapper, 'findAllPending').mockResolvedValue([]);
    jest.spyOn(slotOverrideMapper, 'findByTeacherInRange').mockResolvedValue([]);
    jest.spyOn(teacherSlotOccupancyMapper, 'findByTeacherInRange').mockResolvedValue([]);
    jest.spyOn(timeslotMapper, 'findTeacherLessonsInRange').mockResolvedValue([]);
    jest
      .spyOn(timeslotMapper, 'countWeeklyBookedByTeachers')
      .mockResolvedValue(new Map<string, number>([['tch_00000001', 1]]));
    jest
      .spyOn(timeslotMapper, 'findTaughtBeforeTeacherIds')
      .mockResolvedValue(new Set<string>(['tch_00000001']));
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

    // 2026-12-07 09:00 UTC+8 (Monday): 09:00 expired, 09:30 still unexpired.
    const fixedNowMs = new Date('2026-12-07T01:00:00.000Z').getTime();
    const availabilityBoardService = new AvailabilityBoardService({
      teacherProfileMapper,
      teacherPriceScheduleMapper,
      teacherWeeklyTemplateMapper,
      slotOverrideMapper,
      occupancyMapper: teacherSlotOccupancyMapper,
      timeslotMapper,
      studentProfileMapper,
      now: () => fixedNowMs,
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
      schedulingEngineService,
      availabilityBoardService,
      teacherProfileMapper,
      teacherPriceScheduleMapper,
      teacherWeeklyTemplateMapper,
      slotOverrideMapper,
      teacherSlotOccupancyMapper,
      timeslotMapper,
      studentProfileMapper,
    });

    const boardRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/availability-board?dateFrom=2099-01-05&dateTo=2099-01-05&mode=TEMP&studentProfileId=stu_00000001',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(boardRes.statusCode).toBe(200);
    expect(boardRes.json().teachers).toHaveLength(1);
    expect(boardRes.json().teachers[0]).toMatchObject({
      teacherId: 'tch_00000001',
      priceTierPoints: 18,
      openSlotCount: 2,
      weeklyBookedCount: 1,
      weeklyCapacity: 2,
      taughtBefore: true,
    });
    expect(boardRes.json().teachers[0].availableByDate['2099-01-05']).toEqual(['09:00', '09:30']);

    const todayUtc8 = '2026-12-07';
    const todayBoardRes = await app.inject({
      method: 'GET',
      url: `/api/dream/v1/scheduling/availability-board?dateFrom=${todayUtc8}&dateTo=${todayUtc8}&mode=TEMP`,
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(todayBoardRes.statusCode).toBe(200);
    expect(todayBoardRes.json().teachers[0].openSlotCount).toBe(1);
    expect(todayBoardRes.json().teachers[0].availableByDate[todayUtc8]).toEqual(['09:30']);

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
            tiersByPrice: [{ priceTierPoints: 18, unscheduledCount: 4 }],
            contactPhoneLast4: '1234',
            lastPaid1v1HolderMonitorName: 'Monitor Alpha',
            isCrossMonitorLastHolder: false,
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
          tiersByPrice: [{ priceTierPoints: 18, unscheduledCount: 4 }],
          contactPhoneLast4: '1234',
          lastPaid1v1HolderMonitorName: 'Monitor Alpha',
          isCrossMonitorLastHolder: false,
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
        accountName: 'Monitor Alpha',
        role: 'MONITOR',
        isPermanentMasterAdmin: false,
        monitorProfileId: 'mon_00000001',
        teacherProfileId: null,
      }
    );
  });

  it('serves GET /scheduling/availability-contexts with role isolation and zero PII, and returns teacherMeta on GET /calendar/teacher-week', async () => {
    const studentProfileMapper = new StudentProfileMapper();
    const timeslotMapper = new TimeslotMapper();
    const classMapper = new ClassMapper();
    const teacherProfileMapper = new TeacherProfileMapper();

    jest
      .spyOn(studentProfileMapper, 'listAllActiveOrUnboundForAvailability')
      .mockResolvedValue([
        {
          id: 'stu_all_0001',
          nickname: 'AllStudent',
          status: 'ACTIVE',
          trialOwnerMonitorId: null,
          preferredScheduleSlots: [],
        },
      ]);
    jest
      .spyOn(studentProfileMapper, 'listDynamicForMonitorAvailability')
      .mockResolvedValue([
        {
          id: 'stu_mon_0001',
          nickname: 'MonStudent',
          status: 'UNBOUND',
          trialOwnerMonitorId: 'mon_00000001',
          preferredScheduleSlots: [{ weekday: 2, startTime: '14:00', endTime: '15:00' }],
        },
      ]);
    jest
      .spyOn(studentProfileMapper, 'searchAvailabilityCandidatesByNickname')
      .mockResolvedValue([
        {
          id: 'stu_srch_001',
          nickname: 'Marcus01',
          status: 'ACTIVE',
          trialOwnerMonitorId: null,
          preferredScheduleSlots: [],
        },
      ]);
    jest.spyOn(studentProfileMapper, 'listByParentAccount').mockResolvedValue([
      {
        id: 'stu_par_0001',
        accountId: 'acc_par_1',
        status: 'ACTIVE',
        realName: 'Parent Secret Name',
        englishName: 'Kid',
        surnameInitial: 'P',
        age: 8,
        nickname: 'KidA',
        nicknameSuffix: '',
        gender: 'undisclosed',
        birthDate: null,
        avatarKey: null,
        preferredCourseTypeIds: [],
        archiveReasonType: null,
        preferredScheduleSlots: [{ weekday: 6, startTime: '09:00', endTime: '10:00' }],
        studentNote: 'private note',
        noteVersion: 1,
        schedulePrefVersion: 1,
        trialOwnerMonitorId: null,
        trialContact: 'wx_private_trial',
        contactInfo: '13800138000',
        classinQrKey: null,
        claimedAt: null,
        archivedAt: null,
        reactivatedAt: null,
        reactivateCount: 0,
        lastTrialTsSettledAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      },
    ]);

    jest
      .spyOn(timeslotMapper, 'listUnscheduledTierSummariesByStudents')
      .mockResolvedValue(new Map([['stu_mon_0001', { 18: 3 }]]));
    jest
      .spyOn(timeslotMapper, 'countUnscheduledByClasses')
      .mockResolvedValue(new Map([['cls_00000001', 4]]));
    jest.spyOn(classMapper, 'listByFilter').mockResolvedValue([
      {
        id: 'cls_00000001',
        name: 'Starter Class',
        shortName: 'ST-1',
        monitorProfileId: 'mon_00000001',
        teacherProfileId: 'tch_00000001',
        maxStudents: 3,
        feePointsPerLesson: 12,
        status: 'ACTIVE',
        hasEverOrdered: false,
        firstScheduledAt: null,
        autoRenewalPaused: false,
        createdBy: 'acc_mon_1',
        archivedAt: null,
        dissolvedAt: null,
        dissolveReason: null,
        dissolveDisposition: null,
        dissolveRemark: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      },
    ]);
    jest.spyOn(teacherProfileMapper, 'findAllWithDetails').mockResolvedValue([
      {
        id: 'tch_00000001',
        displayName: 'Teacher Alice',
        status: 'ACTIVE',
        priceTierPoints: 18,
      } as never,
    ]);

    const availabilityBoardService = new AvailabilityBoardService({
      studentProfileMapper,
      timeslotMapper,
      classMapper,
      teacherProfileMapper,
    });

    const slotOverrideMapper = new SlotOverrideMapper();
    const occupancyMapper = new TeacherSlotOccupancyMapper();
    const calTimeslotMapper = new TimeslotMapper();
    jest.spyOn(calTimeslotMapper, 'findTeacherLessonsInRange').mockResolvedValue([]);
    jest.spyOn(occupancyMapper, 'findByTeacherInRange').mockResolvedValue([]);
    jest.spyOn(slotOverrideMapper, 'findByTeacherInRange').mockResolvedValue([]);
    const calendarGridService = new CalendarGridService({
      timeslotMapper: calTimeslotMapper,
      occupancyMapper,
      slotOverrideMapper,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue({
          teacherId: 'tch_00000001',
          displayName: 'Teacher Alice',
          monitorProfileId: 'mon_00000001',
          status: 'ACTIVE',
          resignationDate: null,
          currentPriceTierId: 'tier_18',
          currentPricePoints: 18,
          pendingPriceSchedule: null,
          weeklyTemplate: { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
        }),
      },
    });

    const identityService = new IdentityContextService();
    jest.spyOn(identityService, 'resolveRolesFromCache').mockImplementation(async (accountId) => {
      if (accountId === 'acc_adm_1') {
        return {
          accountId,
          primaryRole: 'admin',
          effectiveRoles: ['admin'],
          adminAccount: { id: 'adm_1', displayName: 'Admin One', isPermanentPrimary: true },
          monitorProfile: null,
          teacherProfile: null,
        };
      }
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
          teacherProfile: { id: 'tch_00000001', displayName: 'Teacher Alice', status: 'ACTIVE' },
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
      parentBrowseGateService: createAllowBrowseGateService(),
      availabilityBoardService,
      calendarGridService,
    });

    const teacherForbidden = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/availability-contexts',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_tch_1',
        'x-roles': 'teacher',
      },
    });
    expect(teacherForbidden.statusCode).toBe(403);

    const shortSearchRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/availability-contexts?q=ab',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(shortSearchRes.statusCode).toBe(400);

    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/availability-contexts',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_adm_1',
        'x-roles': 'admin',
      },
    });
    expect(adminRes.statusCode).toBe(200);
    expect(adminRes.json().students.map((s: { id: string }) => s.id)).toEqual(['stu_all_0001']);
    expect(adminRes.json().classes).toHaveLength(1);
    expect(adminRes.json().classes[0].teacherDisplayName).toBe('Teacher Alice');
    expect(adminRes.json().activePriceTiers).toEqual([18]);

    const monitorRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/availability-contexts',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(monitorRes.statusCode).toBe(200);
    expect(monitorRes.json().students[0].id).toBe('stu_mon_0001');
    expect(monitorRes.json().students[0].tiersByPrice).toEqual({ '18': 3 });

    const monitorSearchRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/availability-contexts?q=Mar',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(monitorSearchRes.statusCode).toBe(200);
    expect(monitorSearchRes.json().students.map((s: { id: string }) => s.id)).toEqual([
      'stu_srch_001',
    ]);

    const parentRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/scheduling/availability-contexts',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_par_1',
        'x-roles': 'parent',
      },
    });
    expect(parentRes.statusCode).toBe(200);
    expect(parentRes.json().classes).toEqual([]);
    expect(parentRes.json().students).toEqual([
      {
        id: 'stu_par_0001',
        nickname: 'KidA',
        status: 'ACTIVE',
        tiersByPrice: {},
        totalUnscheduledCount: 0,
        preferredScheduleSlots: [{ weekday: 6, startTime: '09:00', endTime: '10:00' }],
      },
    ]);
    const parentRaw = parentRes.body;
    expect(parentRaw).not.toContain('realName');
    expect(parentRaw).not.toContain('contactInfo');
    expect(parentRaw).not.toContain('trialContact');
    expect(parentRaw).not.toContain('Parent Secret Name');
    expect(parentRaw).not.toContain('13800138000');

    const weekRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001&cycleOffset=0&weekIndex=1',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': 'acc_mon_1',
        'x-roles': 'monitor',
      },
    });
    expect(weekRes.statusCode).toBe(200);
    expect(weekRes.json().teacherMeta).toEqual({
      teacherId: 'tch_00000001',
      displayName: 'Teacher Alice',
      priceTierPoints: 18,
      monitorProfileId: 'mon_00000001',
      status: 'ACTIVE',
    });
  });

  it('supports Step 2 M1B teacher-week penetration params, teacher access to group-class-week, and GET /calendar/monitor-teachers-load RBAC', async () => {
    const gridService = new CalendarGridService();
    const teacherWeekSpy = jest
      .spyOn(gridService, 'getTeacherWeekGrid')
      .mockResolvedValue({
        weekStartDate: '2026-11-30',
        weekEndDate: '2026-12-06',
        cycleIndex: 0,
        weekInCycle: 1,
        minTimeSlot: '09:00',
        maxTimeSlot: '10:00',
        visibleTimeSlots: ['09:00', '09:30'],
        foldedGaps: [],
        days: [],
        serverNowMs: Date.parse('2026-11-30T00:00:00.000Z'),
      });
    const groupWeekSpy = jest
      .spyOn(gridService, 'getGroupClassWeekGrid')
      .mockResolvedValue({
        weekStartDate: '2026-11-30',
        weekEndDate: '2026-12-06',
        cycleIndex: 0,
        weekInCycle: 1,
        minTimeSlot: '09:00',
        maxTimeSlot: '10:00',
        visibleTimeSlots: ['09:00', '09:30'],
        foldedGaps: [],
        days: [],
        isArchivedReadOnly: true,
        serverNowMs: Date.parse('2026-11-30T00:00:00.000Z'),
      });
    const loadSpy = jest
      .spyOn(gridService, 'getMonitorTeachersWeeklyLoad')
      .mockResolvedValue([
        {
          teacherId: 'tch_00000001',
          displayName: 'Alice',
          priceTierPoints: 100,
          status: 'ACTIVE',
          resignationDate: null,
          weeklyBookedCount: 4,
          weeklyCapacity: 10,
        },
      ]);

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
          teacherProfile: {
            id: 'tch_00000001',
            displayName: 'Alice',
            status: 'ACTIVE',
            monitorProfileId: 'mon_00000001',
          },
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

    const app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      calendarGridService: gridService,
      identityService,
      parentBrowseGateService: createAllowBrowseGateService(),
    });
    await app.ready();

    try {
      const penRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001&studentProfileId=stu_00000001&bookingMode=PARENT_TEACHER_PICK',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'acc_par_1',
          'x-roles': 'parent',
        },
      });
      expect(penRes.statusCode).toBe(200);
      expect(teacherWeekSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          teacherId: 'tch_00000001',
          studentProfileId: 'stu_00000001',
          bookingMode: 'PARENT_TEACHER_PICK',
        }),
        expect.objectContaining({ role: 'PARENT' })
      );

      const tchGrpRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/group-class-week?classId=cls_00000001',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'acc_tch_1',
          'x-roles': 'teacher',
        },
      });
      expect(tchGrpRes.statusCode).toBe(200);
      expect(groupWeekSpy).toHaveBeenCalledWith(
        expect.objectContaining({ classId: 'cls_00000001' }),
        expect.objectContaining({ role: 'TEACHER', teacherProfileId: 'tch_00000001' })
      );

      const tchLoadRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/monitor-teachers-load?weekStart=2026-11-30',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'acc_tch_1',
          'x-roles': 'teacher',
        },
      });
      expect(tchLoadRes.statusCode).toBe(403);

      const monLoadRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/monitor-teachers-load?weekStart=2026-11-30',
        headers: {
          authorization: 'Bearer mock-access-token',
          'x-account-id': 'acc_mon_1',
          'x-roles': 'monitor',
        },
      });
      expect(monLoadRes.statusCode).toBe(200);
      expect(loadSpy).toHaveBeenCalledWith(
        '2026-11-30',
        expect.objectContaining({ role: 'MONITOR', monitorProfileId: 'mon_00000001' })
      );
      expect(monLoadRes.json().items).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it('supports compact=1 on all 4 calendar endpoints, keeps default non-compact, and filters today-dispatch before compacting', async () => {
    const mockCalendarGridService = {
      getTeacherWeekGrid: jest.fn(),
      getStudentWeekGrid: jest.fn(),
      getGroupClassWeekGrid: jest.fn(),
      getTodayDispatch: jest.fn(),
      getMonitorTeachersWeeklyLoad: jest.fn(),
    } as unknown as CalendarGridService;

    const weekGridWithEmptyAndLesson: CalendarWeekGridDto = {
      ...makeSampleGrid(),
      days: [
        {
          lessonDate: '2026-12-07',
          weekday: 1,
          cells: {
            '06:00': {
              lessonDate: '2026-12-07',
              slotStartAt: '06:00',
              slotEndAt: '06:30',
              color: 'GRAY_OFF',
              spanRows: 1,
            },
            '10:00': {
              lessonDate: '2026-12-07',
              slotStartAt: '10:00',
              slotEndAt: '10:30',
              color: 'ORANGE_FIXED',
              spanRows: 1,
              timeslotId: 'ts0000000001',
              leaveState: 'NONE',
              coursewares: [],
            },
          },
        },
      ],
    };

    jest.spyOn(mockCalendarGridService, 'getTeacherWeekGrid').mockResolvedValue(weekGridWithEmptyAndLesson);
    jest.spyOn(mockCalendarGridService, 'getStudentWeekGrid').mockResolvedValue(weekGridWithEmptyAndLesson);
    jest.spyOn(mockCalendarGridService, 'getGroupClassWeekGrid').mockResolvedValue(weekGridWithEmptyAndLesson);
    jest.spyOn(mockCalendarGridService, 'getTodayDispatch').mockResolvedValue(makeSampleDispatch());

    const identityService = createMockIdentityService({
      accountId: 'acc_mon_compact',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor'],
      adminAccount: null,
      monitorProfile: { id: 'mon_00000001', displayName: 'Mon1', status: 'ACTIVE' },
      teacherProfile: null,
    });

    const app = await buildApp({
      skipDbInit: true,
      enableCompression: false,
      calendarGridService: mockCalendarGridService,
      identityService,
    });
    await app.ready();

    const headers = {
      authorization: 'Bearer mock-access-token',
      'x-account-id': 'acc_mon_compact',
      'x-roles': 'monitor',
    };

    try {
      const plainRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/student-week?studentProfileId=stu_00000001',
        headers,
      });
      expect(plainRes.statusCode).toBe(200);
      const plainJson = plainRes.json();
      expect(plainJson.compactVersion).toBeUndefined();
      expect(plainJson.days[0].cells['06:00']).toBeDefined();

      const compactStudentRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/student-week?studentProfileId=stu_00000001&compact=1',
        headers,
      });
      expect(compactStudentRes.statusCode).toBe(200);
      const compactStudentJson = compactStudentRes.json();
      expect(compactStudentJson.compactVersion).toBe(1);
      expect(compactStudentJson.days[0].cells['06:00']).toBeUndefined();
      expect(compactStudentJson.days[0].cells['10:00']).toEqual({
        color: 'ORANGE_FIXED',
        timeslotId: 'ts0000000001',
      });

      const compactTeacherRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/teacher-week?teacherId=tch_00000001&compact=true',
        headers,
      });
      expect(compactTeacherRes.statusCode).toBe(200);
      expect(compactTeacherRes.json().compactVersion).toBe(1);

      const compactGroupRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/group-class-week?classId=cls_00000001&compact=1',
        headers,
      });
      expect(compactGroupRes.statusCode).toBe(200);
      expect(compactGroupRes.json().compactVersion).toBe(1);

      const compactDispatchRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/today-dispatch?keyword=Alice&compact=1',
        headers,
      });
      expect(compactDispatchRes.statusCode).toBe(200);
      const compactDispatchJson = compactDispatchRes.json();
      expect(compactDispatchJson.compactVersion).toBe(1);
      expect(compactDispatchJson.items).toBeUndefined();
      expect(compactDispatchJson.teachers).toHaveLength(1);

      const invalidCompactRes = await app.inject({
        method: 'GET',
        url: '/api/dream/v1/calendar/student-week?studentProfileId=stu_00000001&compact=abc',
        headers,
      });
      expect(invalidCompactRes.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
