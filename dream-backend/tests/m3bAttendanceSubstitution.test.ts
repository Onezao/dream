/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { FastifyInstance } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  AttendanceAnomalyMapper,
  AttendanceService,
  IdentityContextService,
  LeaveAndRescheduleService,
  OperationRecordMapper,
  SubstitutionService,
  TeacherHistoryService,
  TimeSlotClock,
  TimeslotMapper,
  type RoleResolutionSnapshot,
} from '@topeetop/dream-core';
import { buildApp } from '../src/app.js';
import { resetConfigCache } from '../src/config/env.config.js';
import {
  resetIdentityContextService,
  setActiveAccountLookup,
  resetActiveAccountLookup,
} from '../src/middlewares/auth.middleware.js';

function createMockIdentityService(snapshot: RoleResolutionSnapshot): IdentityContextService {
  const service = new IdentityContextService();
  jest.spyOn(service, 'resolveRolesFromCache').mockResolvedValue(snapshot);
  return service;
}

function createMockEntityDisplayCacheService() {
  return {
    getTeacherDisplayByIds: jest.fn().mockResolvedValue(new Map()),
    getStudentDisplayByIds: jest.fn().mockResolvedValue(new Map()),
    getClassDisplayByIds: jest.fn().mockResolvedValue(new Map()),
  };
}

const monitorSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_mon_0001',
  primaryRole: 'monitor',
  effectiveRoles: ['monitor'],
  adminAccount: null,
  monitorProfile: { id: 'mon_00000001', displayName: 'Monitor Alpha', status: 'ACTIVE' },
  teacherProfile: null,
};

const adminSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_adm_0001',
  primaryRole: 'admin',
  effectiveRoles: ['admin'],
  adminAccount: { id: 'adm_00000001', displayName: 'Admin One', isPermanentPrimary: false },
  monitorProfile: null,
  teacherProfile: null,
};

const teacherSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_tch_0001',
  primaryRole: 'teacher',
  effectiveRoles: ['teacher'],
  adminAccount: null,
  monitorProfile: null,
  teacherProfile: { id: 'tch_00000001', displayName: 'Teacher Daisy', status: 'ACTIVE' },
};

const parentSnapshot: RoleResolutionSnapshot = {
  accountId: 'acc_par_0001',
  primaryRole: 'parent',
  effectiveRoles: ['parent'],
  adminAccount: null,
  monitorProfile: null,
  teacherProfile: null,
};

describe('M3B Attendance, Leave & Substitution API routes', () => {
  let app: FastifyInstance | null = null;

  beforeEach(() => {
    resetConfigCache();
    resetIdentityContextService();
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

  it('handles 1v1 leave, same-teacher move, change-student, teacher leave & resume, and mark-exception', async () => {
    const leaveAndRescheduleService = new LeaveAndRescheduleService();
    const attendanceService = new AttendanceService();

    jest.spyOn(leaveAndRescheduleService, 'submitOneOnOneLeave').mockResolvedValue({
      processedTimeslotIds: ['ts_00000001'],
      disposition: 'UNSCHEDULED',
      operationRecordId: 'opr_00000001',
      isCrossGroupRescue: false,
    });
    jest.spyOn(leaveAndRescheduleService, 'moveSameTeacher').mockResolvedValue({
      movedTimeslotIds: ['ts_00000001'],
      operationRecordId: 'opr_00000002',
      isCrossGroupRescue: false,
    });
    jest.spyOn(leaveAndRescheduleService, 'changeStudent').mockResolvedValue({
      timeslotId: 'ts_00000001',
      actualStudentProfileId: 'stu_00000002',
      isCrossFamily: true,
      operationRecordId: 'opr_00000003',
    });
    jest.spyOn(leaveAndRescheduleService, 'submitTeacherLeave').mockResolvedValue({
      leaveRequestId: 'tlr_00000001',
      affectedTimeslotIds: ['ts_00000002'],
      idleSlotStarts: ['09:00'],
      ticketIds: ['sub_00000001'],
    });
    jest.spyOn(leaveAndRescheduleService, 'resumeTeacherLeave').mockResolvedValue({
      resumedTimeslotIds: ['ts_00000002'],
      skippedAssignedTimeslotIds: [],
      restoredIdleSlots: ['09:00'],
    });
    jest.spyOn(attendanceService, 'markException').mockResolvedValue({
      timeslotId: 'ts_00000003',
      action: 'TEACHER_LATE',
      attributedTeacherId: 'tch_00000001',
      anomalyId: 'ano_00000001',
      operationRecordId: 'opr_00000004',
    });

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(monitorSnapshot),
      leaveAndRescheduleService,
      attendanceService,
    });

    const leaveRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/1v1-leave',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        timeslotIds: ['ts_00000001'],
        under3hDisposition: 'LENIENT_RETURN',
        reason: 'Sick leave',
      },
    });
    expect(leaveRes.statusCode).toBe(200);
    expect(leaveRes.json()).toMatchObject({
      processedTimeslotIds: ['ts_00000001'],
      disposition: 'UNSCHEDULED',
    });

    const moveRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/same-teacher-move',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        timeslotIds: ['ts_00000001'],
        targetLessonDate: '2026-12-10',
        targetSlotStartAt: '19:00',
      },
    });
    expect(moveRes.statusCode).toBe(200);
    expect(moveRes.json().movedTimeslotIds).toEqual(['ts_00000001']);

    const changeRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/change-student',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        timeslotId: 'ts_00000001',
        targetStudentProfileId: 'stu_00000002',
        crossFamilyNote: 'Parent agreed to swap',
      },
    });
    expect(changeRes.statusCode).toBe(200);
    expect(changeRes.json().isCrossFamily).toBe(true);

    const tLeaveRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/teacher-leave',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        teacherId: 'tch_00000001',
        lessonDate: '2026-12-10',
        slotStartAts: ['09:00', '09:30'],
        reason: 'Sudden fever',
      },
    });
    expect(tLeaveRes.statusCode).toBe(200);
    expect(tLeaveRes.json().leaveRequestId).toBe('tlr_00000001');

    const tResumeRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/teacher-leave/resume',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        teacherId: 'tch_00000001',
        lessonDate: '2026-12-10',
        slotStartAts: ['09:00', '09:30'],
      },
    });
    expect(tResumeRes.statusCode).toBe(200);
    expect(tResumeRes.json().resumedTimeslotIds).toEqual(['ts_00000002']);

    const markRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/mark-exception',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        timeslotId: 'ts_00000003',
        action: 'TEACHER_LATE',
        reason: 'Late by 10 mins',
      },
    });
    expect(markRes.statusCode).toBe(200);
    expect(markRes.json().action).toBe('TEACHER_LATE');
  });

  it('enforces role guards and monitor isolation on operation-records and anomalies', async () => {
    const operationRecordMapper = new OperationRecordMapper();
    const attendanceAnomalyMapper = new AttendanceAnomalyMapper();

    const sampleRecord = {
      id: 'opr_00000001',
      operatorId: 'acc_mon_0001',
      operatorName: 'Monitor Alpha',
      operatorRole: 'MONITOR',
      actionType: 'ASSIGN_SUB',
      targetSummary: 'AliceZ12 · 19:00',
      detailSummary: 'Assigned Daisy -> Mia',
      responsibleTeacherId: 'tch_00000001',
      isUnder3h: true,
      isCrossGroupRescue: false,
      origOwnerName: null,
      reason: 'Emergency sub',
      contextJson: null,
      createdAt: new Date('2026-12-01T10:00:00Z'),
    };
    const listRecordsSpy = jest.spyOn(operationRecordMapper, 'list').mockResolvedValue([
      sampleRecord,
    ]);
    const countRecordsSpy = jest.spyOn(operationRecordMapper, 'count').mockResolvedValue(1);
    const monitorFacetsSpy = jest
      .spyOn(operationRecordMapper, 'listMonitorFacets')
      .mockResolvedValue([{ operatorId: 'acc_mon_0002', operatorName: 'Monitor Beta', count: 4 }]);
    const listAnomaliesSpy = jest.spyOn(attendanceAnomalyMapper, 'list').mockResolvedValue([]);

    // Monitor view: forced to own accountId even if monitorId query param is passed
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(monitorSnapshot),
      operationRecordMapper,
      attendanceAnomalyMapper,
      entityDisplayCacheService: createMockEntityDisplayCacheService() as never,
    });

    const monRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?monitorId=acc_other&page=1&pageSize=20',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
    });
    expect(monRes.statusCode).toBe(200);
    expect(monRes.json()).toMatchObject({
      total: 1,
      page: 1,
      pageSize: 20,
      monitorFacets: [],
    });
    expect(monitorFacetsSpy).not.toHaveBeenCalled();

    const monitorFilter = listRecordsSpy.mock.calls[0][0] as {
      operatorId?: string;
      actionTypes?: string[];
      from: Date;
      to: Date;
      sort?: 'newest' | 'oldest';
      limit: number;
      offset: number;
    };
    expect(monitorFilter.operatorId).toBe('acc_mon_0001');
    expect(monitorFilter.actionTypes).toBeUndefined();
    expect(monitorFilter.sort).toBe('newest');
    expect(monitorFilter.limit).toBe(20);
    expect(monitorFilter.offset).toBe(0);
    expect(monitorFilter.to).toBeInstanceOf(Date);
    // Default window: from = UTC+8 natural-day 00:00 of (today - 7 days), to = now.
    const expectedFromStr = TimeSlotClock.addDaysIsoDate(
      TimeSlotClock.getTodayDateUtc8(monitorFilter.to),
      -7
    );
    const { year, month, day } = TimeSlotClock.parseIsoDate(expectedFromStr);
    const expectedFrom = new Date(Date.UTC(year, month - 1, day, -8, 0, 0, 0));
    expect(monitorFilter.from.getTime()).toBe(expectedFrom.getTime());
    expect(countRecordsSpy).toHaveBeenCalledWith(monitorFilter);

    const anomRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/anomalies?domain=TEACHER&weekStart=2026-12-07',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
    });
    expect(anomRes.statusCode).toBe(200);
    expect(listAnomaliesSpy).toHaveBeenCalledWith({
      teacherId: undefined,
      recordDomain: 'TEACHER',
      weekStartDate: '2026-12-07',
    });

    await app.close();

    // Admin view: can filter by monitorId and category
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(adminSnapshot),
      operationRecordMapper,
      attendanceAnomalyMapper,
      entityDisplayCacheService: createMockEntityDisplayCacheService() as never,
    });

    const admRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?monitorId=acc_mon_0002&category=SUBSTITUTION&sort=oldest&page=2&pageSize=10',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(admRes.statusCode).toBe(200);
    const adminFilter = listRecordsSpy.mock.calls[1][0] as {
      operatorId?: string;
      actionTypes?: string[];
      from: Date;
      to: Date;
      sort?: 'newest' | 'oldest';
      limit: number;
      offset: number;
    };
    expect(adminFilter.operatorId).toBe('acc_mon_0002');
    expect(adminFilter.actionTypes).toEqual([
      'ONE_STEP_SUB_ASSIGN',
      'ONE_STEP_LEAVE_ONLY',
      'ASSIGN_SUB',
      'REVOKE_SUB',
      'GROUP_PAUSE',
      'PARENT_PENDING_RELEASE',
    ]);
    expect(adminFilter.sort).toBe('oldest');
    expect(adminFilter.limit).toBe(10);
    expect(adminFilter.offset).toBe(10);

    // Facets ignore the selected monitor and share the list's time/category window.
    const admBody = admRes.json();
    expect(admBody.monitorFacets).toEqual([
      { operatorId: 'acc_mon_0002', operatorName: 'Monitor Beta', count: 4 },
    ]);
    expect(monitorFacetsSpy).toHaveBeenCalledTimes(1);
    const facetFilter = monitorFacetsSpy.mock.calls[0][0] as {
      actionTypes?: string[];
      from: Date;
      to: Date;
      operatorId?: string;
    };
    expect(facetFilter).not.toHaveProperty('operatorId');
    expect(facetFilter.actionTypes).toEqual(adminFilter.actionTypes);
    expect(facetFilter.from.getTime()).toBe(adminFilter.from.getTime());
    expect(facetFilter.to.getTime()).toBe(adminFilter.to.getTime());
  });

  it('returns total and navigation pointers from contextJson timeslots', async () => {
    const operationRecordMapper = new OperationRecordMapper();
    const timeslotMapper = new TimeslotMapper();

    const studentRecord = {
      id: 'opr_00000001',
      operatorId: 'acc_mon_0001',
      operatorName: 'Monitor Alpha',
      operatorRole: 'MONITOR',
      actionType: 'ASSIGN_SUB',
      targetSummary: 'AliceZ12 · 19:00',
      detailSummary: 'Assigned Daisy -> Mia',
      responsibleTeacherId: 'tch_00000001',
      isUnder3h: true,
      isCrossGroupRescue: false,
      origOwnerName: null,
      reason: 'Emergency sub',
      contextJson: { timeslotId: 'ts_00000001', isCrossHighTier: true },
      createdAt: new Date('2026-12-01T10:00:00Z'),
    };
    const groupRecord = {
      ...studentRecord,
      id: 'opr_00000002',
      contextJson: { timeslotIds: ['ts_00000002'], classId: 'cls_00000001' },
    };
    jest.spyOn(operationRecordMapper, 'list').mockResolvedValue([studentRecord, groupRecord]);
    jest.spyOn(operationRecordMapper, 'count').mockResolvedValue(2);
    jest.spyOn(operationRecordMapper, 'listMonitorFacets').mockResolvedValue([]);
    const findByIdsSpy = jest.spyOn(timeslotMapper, 'findByIds').mockResolvedValue([
      {
        id: 'ts_00000001',
        studentProfileId: 'stu_00000001',
        actualStudentProfileId: null,
        classId: null,
        lessonDate: '2026-12-10',
      } as never,
      {
        id: 'ts_00000002',
        studentProfileId: null,
        actualStudentProfileId: null,
        classId: 'cls_00000001',
        lessonDate: '2026-12-11',
      } as never,
    ]);

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(adminSnapshot),
      operationRecordMapper,
      timeslotMapper,
      entityDisplayCacheService: createMockEntityDisplayCacheService() as never,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?page=1&pageSize=20',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(2);
    expect(findByIdsSpy).toHaveBeenCalledWith(['ts_00000001', 'ts_00000002']);
    expect(body.items[0].navigation).toEqual({
      studentProfileId: 'stu_00000001',
      classId: null,
      teacherId: 'tch_00000001',
      timeslotId: 'ts_00000001',
      lessonDate: '2026-12-10',
    });
    expect(body.items[1].navigation).toEqual({
      studentProfileId: null,
      classId: 'cls_00000001',
      teacherId: 'tch_00000001',
      timeslotId: 'ts_00000002',
      lessonDate: '2026-12-11',
    });
    // Cross-high-tier is surfaced as a first-class boolean derived from contextJson.
    expect(body.items[0].isCrossHighTier).toBe(true);
    expect(body.items[1].isCrossHighTier).toBe(false);
    // Raw contextJson (and any sensitive keys) must be stripped from the response.
    expect(body.items[0]).not.toHaveProperty('contextJson');
    expect(body.items[1]).not.toHaveProperty('contextJson');
  });

  it('returns navigation pointers for assign, revoke, and anomaly-refund records', async () => {
    const operationRecordMapper = new OperationRecordMapper();
    const timeslotMapper = new TimeslotMapper();

    const baseRecord = {
      operatorId: 'acc_adm_0001',
      operatorName: 'Admin One',
      operatorRole: 'ADMIN',
      targetSummary: 'Timeslot',
      detailSummary: 'Action',
      responsibleTeacherId: 'tch_00000001',
      isUnder3h: false,
      isCrossGroupRescue: false,
      origOwnerName: null,
      reason: null,
      createdAt: new Date('2026-12-01T10:00:00Z'),
    };
    jest.spyOn(operationRecordMapper, 'list').mockResolvedValue([
      {
        ...baseRecord,
        id: 'opr_assign',
        actionType: 'ASSIGN_SUB',
        contextJson: { timeslotId: 'ts_assign01', isCrossHighTier: false },
      },
      {
        ...baseRecord,
        id: 'opr_revoke',
        actionType: 'REVOKE_SUB',
        contextJson: { timeslotId: 'ts_revoke01' },
      },
      {
        ...baseRecord,
        id: 'opr_refund',
        actionType: 'ANOMALY_REFUND',
        contextJson: {
          cancelledTimeslotId: 'ts_refund01',
          replacementTimeslotId: 'ts_repl0001',
        },
      },
    ]);
    jest.spyOn(operationRecordMapper, 'count').mockResolvedValue(3);
    jest.spyOn(operationRecordMapper, 'listMonitorFacets').mockResolvedValue([]);
    const findByIdsSpy = jest.spyOn(timeslotMapper, 'findByIds').mockResolvedValue([
      {
        id: 'ts_assign01',
        studentProfileId: 'stu_00000001',
        actualStudentProfileId: null,
        classId: null,
        lessonDate: '2026-12-01',
      } as never,
      {
        id: 'ts_revoke01',
        studentProfileId: null,
        actualStudentProfileId: 'stu_00000002',
        classId: 'cls_00000001',
        lessonDate: '2026-12-02',
      } as never,
      {
        id: 'ts_refund01',
        studentProfileId: 'stu_00000003',
        actualStudentProfileId: null,
        classId: null,
        lessonDate: '2026-12-03',
      } as never,
    ]);

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(adminSnapshot),
      operationRecordMapper,
      timeslotMapper,
      entityDisplayCacheService: createMockEntityDisplayCacheService() as never,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?page=1&pageSize=20',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(findByIdsSpy).toHaveBeenCalledWith([
      'ts_assign01',
      'ts_revoke01',
      'ts_refund01',
    ]);
    const body = res.json();
    expect(body.items.map((item: { navigation: unknown }) => item.navigation)).toEqual([
      {
        studentProfileId: 'stu_00000001',
        classId: null,
        teacherId: 'tch_00000001',
        timeslotId: 'ts_assign01',
        lessonDate: '2026-12-01',
      },
      {
        studentProfileId: 'stu_00000002',
        classId: 'cls_00000001',
        teacherId: 'tch_00000001',
        timeslotId: 'ts_revoke01',
        lessonDate: '2026-12-02',
      },
      {
        studentProfileId: 'stu_00000003',
        classId: null,
        teacherId: 'tch_00000001',
        timeslotId: 'ts_refund01',
        lessonDate: '2026-12-03',
      },
    ]);
  });

  it('maps explicit from/to to inclusive UTC+8 natural days and strips contextJson', async () => {
    const operationRecordMapper = new OperationRecordMapper();
    const timeslotMapper = new TimeslotMapper();

    const listSpy = jest.spyOn(operationRecordMapper, 'list').mockResolvedValue([
      {
        id: 'opr_00000001',
        operatorId: 'acc_adm_0001',
        operatorName: 'Admin One',
        operatorRole: 'ADMIN',
        actionType: 'ASSIGN_SUB',
        targetSummary: 'AliceZ12 · 19:00',
        detailSummary: 'Assigned Daisy -> Mia',
        responsibleTeacherId: 'tch_00000001',
        isUnder3h: false,
        isCrossGroupRescue: false,
        origOwnerName: null,
        reason: null,
        contextJson: { timeslotId: 'ts_00000001', subTeacherId: 'secret_teacher' },
        createdAt: new Date('2026-12-01T10:00:00Z'),
      },
    ]);
    jest.spyOn(operationRecordMapper, 'count').mockResolvedValue(1);
    jest.spyOn(operationRecordMapper, 'listMonitorFacets').mockResolvedValue([]);
    jest.spyOn(timeslotMapper, 'findByIds').mockResolvedValue([]);

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(adminSnapshot),
      operationRecordMapper,
      timeslotMapper,
      entityDisplayCacheService: createMockEntityDisplayCacheService() as never,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?from=2026-12-01&to=2026-12-10&page=1&pageSize=20',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(res.statusCode).toBe(200);

    const filter = listSpy.mock.calls[0][0] as { from: Date; to: Date };
    expect(filter.from.getTime()).toBe(Date.UTC(2026, 11, 1, -8, 0, 0, 0));
    expect(filter.to.getTime()).toBe(Date.UTC(2026, 11, 10, 16, 0, 0, 0) - 1);

    const body = res.json();
    expect(body.total).toBe(1);
    expect(body.items[0]).not.toHaveProperty('contextJson');
  });

  it('degrades to empty monitorFacets when the facet aggregation fails', async () => {
    const operationRecordMapper = new OperationRecordMapper();
    jest.spyOn(operationRecordMapper, 'list').mockResolvedValue([]);
    jest.spyOn(operationRecordMapper, 'count').mockResolvedValue(0);
    jest
      .spyOn(operationRecordMapper, 'listMonitorFacets')
      .mockRejectedValue(new Error('facet aggregation unavailable'));

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(adminSnapshot),
      operationRecordMapper,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?page=1&pageSize=20',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ items: [], total: 0, monitorFacets: [] });
  });

  it('rejects invalid operation-records query values with 400', async () => {
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(adminSnapshot),
    });

    const badDate = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?from=not-a-date',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(badDate.statusCode).toBe(400);

    const badPage = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?page=0',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(badPage.statusCode).toBe(400);

    const badPageSize = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?pageSize=51',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(badPageSize.statusCode).toBe(400);

    const badCategory = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/operation-records?category=NOPE',
      headers: {
        authorization: 'Bearer mock-admin-token',
        'x-account-id': adminSnapshot.accountId,
        'x-roles': 'admin',
      },
    });
    expect(badCategory.statusCode).toBe(400);
  });

  it('handles substitution candidates, one-step, ticket assign & revoke, and parent 403 on revoke', async () => {
    const substitutionService = new SubstitutionService();
    jest.spyOn(substitutionService, 'findCandidateTeachers').mockResolvedValue({
      candidates: [
        {
          teacherId: 'tch_00000002',
          displayName: 'Teacher Mia',
          priceTierPoints: 18,
          tierDelta: 0,
          hasTaughtBefore: true,
          weeklyBookedCount: 12,
          isCrossHighTier: false,
        },
      ],
      unavailableCandidates: [],
      requiresHighTierWarning: false,
    });
    jest.spyOn(substitutionService, 'executeOneStep').mockResolvedValue({
      ticketIds: ['sub_00000001'],
      operationRecordId: 'opr_00000005',
      crossTierMarked: false,
      isCrossGroupRescue: false,
    });
    jest.spyOn(substitutionService, 'assignTicket').mockResolvedValue({
      ticketId: 'sub_00000001',
      timeslotId: 'ts_00000001',
      substituteTeacherId: 'tch_00000002',
      isCrossGroupRescue: false,
    });
    jest.spyOn(substitutionService, 'revokeSubstitution').mockResolvedValue({
      ticketId: 'sub_00000001',
      timeslotId: 'ts_00000001',
      resultingTicketStatus: 'CANCELLED',
      resultingLeaveState: 'NONE',
    });
    jest.spyOn(substitutionService, 'pauseGroupTimeslots').mockResolvedValue({
      pausedCount: 2,
      classId: 'cls_00000001',
      operationRecordId: 'opr_gp_001',
    });

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(monitorSnapshot),
      substitutionService,
    });

    const candRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/substitution/candidates?timeslotIds=ts_00000001,ts_00000002&keyword=Mia',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
    });
    expect(candRes.statusCode).toBe(200);
    expect(candRes.json().candidates).toHaveLength(1);

    const oneStepRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/substitution/one-step',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        timeslotIds: ['ts_00000001'],
        mode: 'ASSIGN',
        subTeacherId: 'tch_00000002',
        attribution: 'TEACHER_REASON',
        reason: 'Teacher sick',
      },
    });
    expect(oneStepRes.statusCode).toBe(200);
    expect(oneStepRes.json().ticketIds).toEqual(['sub_00000001']);

    const assignRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/substitution/tickets/sub_00000001/assign',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        subTeacherId: 'tch_00000002',
        reason: 'Assigned cover',
      },
    });
    expect(assignRes.statusCode).toBe(200);
    expect(assignRes.json().substituteTeacherId).toBe('tch_00000002');

    const revokeRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/substitution/tickets/sub_00000001/revoke',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        reason: 'Original teacher recovered',
      },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json().resultingTicketStatus).toBe('CANCELLED');

    const groupPauseRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/substitution/group-pause',
      headers: {
        authorization: 'Bearer mock-monitor-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
      payload: {
        timeslotIds: ['ts_gp_0001', 'ts_gp_0002'],
        reason: 'Teacher sick leave',
      },
    });
    expect(groupPauseRes.statusCode).toBe(200);
    expect(groupPauseRes.json()).toEqual({
      pausedCount: 2,
      classId: 'cls_00000001',
      operationRecordId: 'opr_gp_001',
    });

    await app.close();

    // Parent cannot revoke or group-pause
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(parentSnapshot),
      substitutionService,
    });
    const parentRevokeRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/substitution/tickets/sub_00000001/revoke',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: { reason: 'Parent try' },
    });
    expect(parentRevokeRes.statusCode).toBe(403);

    const parentGroupPauseRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/substitution/group-pause',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: { timeslotIds: ['ts_gp_0001'], reason: 'Parent try' },
    });
    expect(parentGroupPauseRes.statusCode).toBe(403);
  });

  it('handles parent pending-release with single, batch, role, ownership, and body validation', async () => {
    const substitutionService = new SubstitutionService();
    const releaseSpy = jest
      .spyOn(substitutionService, 'releasePendingTimeslots')
      .mockResolvedValue({
        timeslotId: 'ts_00000001',
        ticketId: 'sub_00000001',
        timeslotIds: ['ts_00000001'],
        ticketIds: ['sub_00000001'],
        releasedCount: 1,
        operationRecordId: 'op_00000001',
      });

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(parentSnapshot),
      substitutionService,
    });

    const singleRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/pending-release',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: { timeslotId: 'ts_00000001', reason: 'Family trip' },
    });
    expect(singleRes.statusCode).toBe(200);
    expect(singleRes.json()).toEqual({
      timeslotId: 'ts_00000001',
      ticketId: 'sub_00000001',
      timeslotIds: ['ts_00000001'],
      ticketIds: ['sub_00000001'],
      releasedCount: 1,
      operationRecordId: 'op_00000001',
    });
    expect(releaseSpy).toHaveBeenCalledWith(
      { timeslotIds: ['ts_00000001'], reason: 'Family trip' },
      expect.objectContaining({ accountId: parentSnapshot.accountId, role: 'PARENT' })
    );

    releaseSpy.mockResolvedValueOnce({
      timeslotId: 'ts_00000001',
      ticketId: 'sub_00000001',
      timeslotIds: ['ts_00000001', 'ts_00000002'],
      ticketIds: ['sub_00000001', 'sub_00000002'],
      releasedCount: 2,
      operationRecordId: 'op_00000002',
    });

    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/pending-release',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: { timeslotIds: ['ts_00000001', 'ts_00000002', 'ts_00000001'], reason: 'Batch release' },
    });
    expect(batchRes.statusCode).toBe(200);
    expect(batchRes.json()).toEqual({
      timeslotId: 'ts_00000001',
      ticketId: 'sub_00000001',
      timeslotIds: ['ts_00000001', 'ts_00000002'],
      ticketIds: ['sub_00000001', 'sub_00000002'],
      releasedCount: 2,
      operationRecordId: 'op_00000002',
    });
    expect(releaseSpy).toHaveBeenLastCalledWith(
      { timeslotIds: ['ts_00000001', 'ts_00000002'], reason: 'Batch release' },
      expect.objectContaining({ accountId: parentSnapshot.accountId, role: 'PARENT' })
    );

    const emptyRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/pending-release',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: {},
    });
    expect(emptyRes.statusCode).toBe(400);

    const tooManyRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/pending-release',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: {
        timeslotIds: ['ts_00000001', 'ts_00000002', 'ts_00000003', 'ts_00000004', 'ts_00000005'],
      },
    });
    expect(tooManyRes.statusCode).toBe(400);

    const badRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/pending-release',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: { timeslotId: '', reason: 'x'.repeat(201) },
    });
    expect(badRes.statusCode).toBe(400);

    await app.close();

    releaseSpy.mockRejectedValue(
      new ApiError('Student profile does not belong to current parent', 403, 'FORBIDDEN')
    );
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(parentSnapshot),
      substitutionService,
    });

    const forbiddenRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/pending-release',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: { timeslotId: 'ts_00000009' },
    });
    expect(forbiddenRes.statusCode).toBe(403);
    expect(forbiddenRes.json().code).toBe('FORBIDDEN');
  });

  it('handles teacher teaching-history and post-lesson notes, and propagates M3B ApiError codes', async () => {
    const teacherHistoryService = new TeacherHistoryService();
    const leaveAndRescheduleService = new LeaveAndRescheduleService();

    jest.spyOn(teacherHistoryService, 'listTeachingHistory').mockResolvedValue({
      items: [],
      totalGrouped: 0,
      hasMore: false,
      summaryStats: {
        normalCount: 8,
        subCoverCount: 2,
        subbedCount: 1,
        exceptionCount: 0,
        billableCount: 10,
      },
    });
    jest.spyOn(teacherHistoryService, 'updatePostLessonNotes').mockResolvedValue({
      timeslotId: 'ts_00000005',
      updated: true,
    });
    jest
      .spyOn(leaveAndRescheduleService, 'submitOneOnOneLeave')
      .mockRejectedValue(
        new ApiError('Parents cannot cancel within 24 hours', 403, 'PARENT_LEAVE_UNDER_24H')
      );

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(teacherSnapshot),
      teacherHistoryService,
      leaveAndRescheduleService,
    });

    const histRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/teacher/teaching-history?range=THIS_MONTH&offset=0&limit=20',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': teacherSnapshot.accountId,
        'x-roles': 'teacher',
      },
    });
    expect(histRes.statusCode).toBe(200);
    expect(histRes.json().summaryStats).toEqual({
      normalCount: 8,
      subCoverCount: 2,
      subbedCount: 1,
      exceptionCount: 0,
      billableCount: 10,
    });

    const notesRes = await app.inject({
      method: 'PATCH',
      url: '/api/dream/v1/teacher/teaching-history/ts_00000005/notes',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': teacherSnapshot.accountId,
        'x-roles': 'teacher',
      },
      payload: {
        studentNote: 'Great pronunciation today.',
        processNote: 'Unit 3 Page 24',
      },
    });
    expect(notesRes.statusCode).toBe(200);
    expect(notesRes.json()).toEqual({ timeslotId: 'ts_00000005', updated: true });

    await app.close();

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(parentSnapshot),
      leaveAndRescheduleService,
    });
    const errRes = await app.inject({
      method: 'POST',
      url: '/api/dream/v1/attendance/1v1-leave',
      headers: {
        authorization: 'Bearer mock-parent-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
      payload: {
        timeslotIds: ['ts_00000001'],
      },
    });
    expect(errRes.statusCode).toBe(403);
    expect(errRes.json().code).toBe('PARENT_LEAVE_UNDER_24H');
  });

  it('guards GET teaching-history with verifyActiveAccount (banned/deleted/unavailable)', async () => {
    const teacherHistoryService = new TeacherHistoryService();
    jest.spyOn(teacherHistoryService, 'listTeachingHistory').mockResolvedValue({
      items: [],
      totalGrouped: 0,
      hasMore: false,
      summaryStats: {
        normalCount: 0,
        subCoverCount: 0,
        subbedCount: 0,
        exceptionCount: 0,
        billableCount: 0,
      },
    });

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(teacherSnapshot),
      teacherHistoryService,
    });

    const headers = {
      authorization: 'Bearer mock-access-token',
      'x-account-id': teacherSnapshot.accountId,
      'x-roles': 'teacher',
    };
    const url = '/api/dream/v1/teacher/teaching-history?range=THIS_MONTH&offset=0&limit=20';

    // Normal active user (default lookup mock from beforeEach) -> 200
    const okRes = await app.inject({ method: 'GET', url, headers });
    expect(okRes.statusCode).toBe(200);

    // banned_until in the future -> 403 ACCOUNT_BANNED
    setActiveAccountLookup(async (id) => ({
      id,
      email: `${id}@topee.top`,
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: new Date('2099-01-01T00:00:00.000Z'),
      lockedUntil: null,
      deletedAt: null,
      accountStatus: 'BANNED',
    }));
    const bannedRes = await app.inject({ method: 'GET', url, headers });
    expect(bannedRes.statusCode).toBe(403);
    expect(bannedRes.json().code).toBe('ACCOUNT_BANNED');

    // deleted_at present -> 403 ACCOUNT_BANNED
    setActiveAccountLookup(async (id) => ({
      id,
      email: `${id}@topee.top`,
      nickname: null,
      emailConfirmedAt: new Date('2026-01-01T00:00:00.000Z'),
      bannedUntil: null,
      lockedUntil: null,
      deletedAt: new Date('2026-01-01T00:00:00.000Z'),
      accountStatus: 'DEACTIVATED',
    }));
    const deletedRes = await app.inject({ method: 'GET', url, headers });
    expect(deletedRes.statusCode).toBe(403);
    expect(deletedRes.json().code).toBe('ACCOUNT_BANNED');

    // lookup throws -> 503 AUTH_SERVICE_UNAVAILABLE
    setActiveAccountLookup(async () => {
      throw new Error('database unavailable');
    });
    const unavailableRes = await app.inject({ method: 'GET', url, headers });
    expect(unavailableRes.statusCode).toBe(503);
    expect(unavailableRes.json().code).toBe('AUTH_SERVICE_UNAVAILABLE');
  });

  it('handles teacher leave handoff-context with role scope and query validation', async () => {
    const leaveAndRescheduleService = new LeaveAndRescheduleService();
    const contextSpy = jest
      .spyOn(leaveAndRescheduleService, 'getTeacherLeaveHandoffContext')
      .mockResolvedValue({
        targets: [
          {
            targetType: 'STUDENT',
            targetId: 'stu_00000001',
            displayName: 'Alice',
            slotStarts: ['10:00', '10:30'],
          },
        ],
        daySlots: [
          {
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            status: 'BOOKED',
            targetSummary: 'Alice',
          },
        ],
      });

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(teacherSnapshot),
      leaveAndRescheduleService,
    });

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/teacher-leave/handoff-context?teacherId=tch_00000001&lessonDate=2026-12-10',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': teacherSnapshot.accountId,
        'x-roles': 'teacher',
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().targets).toHaveLength(1);
    expect(contextSpy).toHaveBeenCalledWith(
      { teacherId: 'tch_00000001', lessonDate: '2026-12-10' },
      expect.objectContaining({ role: 'TEACHER' })
    );

    const badDateRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/teacher-leave/handoff-context?teacherId=tch_00000001&lessonDate=not-a-date',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': teacherSnapshot.accountId,
        'x-roles': 'teacher',
      },
    });
    expect(badDateRes.statusCode).toBe(400);

    const missingTeacherRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/teacher-leave/handoff-context?lessonDate=2026-12-10',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': teacherSnapshot.accountId,
        'x-roles': 'teacher',
      },
    });
    expect(missingTeacherRes.statusCode).toBe(400);

    await app.close();

    contextSpy.mockRejectedValue(
      new ApiError('Teachers can only view their own handoff context', 403, 'FORBIDDEN')
    );
    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(teacherSnapshot),
      leaveAndRescheduleService,
    });
    const otherRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/teacher-leave/handoff-context?teacherId=tch_00000002&lessonDate=2026-12-10',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': teacherSnapshot.accountId,
        'x-roles': 'teacher',
      },
    });
    expect(otherRes.statusCode).toBe(403);
    expect(otherRes.json().code).toBe('FORBIDDEN');
  });

  it('handles GET /attendance/students/:studentProfileId/recent-change-stats with monitor/admin RBAC', async () => {
    const leaveAndRescheduleService = new LeaveAndRescheduleService();
    const statsSpy = jest
      .spyOn(leaveAndRescheduleService, 'getStudentRecentChangeStats')
      .mockResolvedValue({ leaveCount30d: 4, under3hCount30d: 2 });

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(monitorSnapshot),
      leaveAndRescheduleService,
    });

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/students/stu_00000001/recent-change-stats',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': monitorSnapshot.accountId,
        'x-roles': 'monitor',
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({ leaveCount30d: 4, under3hCount30d: 2 });
    expect(statsSpy).toHaveBeenCalledWith(
      'stu_00000001',
      expect.objectContaining({ role: 'MONITOR', monitorProfileId: 'mon_00000001' })
    );

    await app.close();

    app = await buildApp({
      skipDbInit: true,
      identityService: createMockIdentityService(parentSnapshot),
      leaveAndRescheduleService,
    });

    const forbiddenRes = await app.inject({
      method: 'GET',
      url: '/api/dream/v1/attendance/students/stu_00000001/recent-change-stats',
      headers: {
        authorization: 'Bearer mock-access-token',
        'x-account-id': parentSnapshot.accountId,
        'x-roles': 'parent',
      },
    });
    expect(forbiddenRes.statusCode).toBe(403);
    expect(forbiddenRes.json().code).toBe('FORBIDDEN');
  });
});
