/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  OPERATION_RECORD_CATEGORIES,
  OPERATION_RECORD_CATEGORY_ACTION_TYPES,
  OperationRecordMapper,
  OperationRecordQueryService,
  SlotOverrideMapper,
  SlotOverrideService,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
  type AttendanceActorContext,
  type EntityDisplayCacheService,
  type OperationRecordEntity,
  type TeacherOwnershipQueryPort,
  type TeacherScheduleQueryPort,
  type TimeslotRecord,
} from '../../src/index.js';

function createMockRecord(overrides: Partial<OperationRecordEntity> = {}): OperationRecordEntity {
  return {
    id: 'opr_00000001',
    operatorId: 'acc_mon_0001',
    operatorName: 'Monitor Alpha',
    operatorRole: 'MONITOR',
    actionType: 'ASSIGN_SUB',
    targetSummary: 'Timeslot ts_00000001',
    detailSummary: 'Assigned substitute tch_00000002 to timeslot ts_00000001',
    responsibleTeacherId: 'tch_00000001',
    isUnder3h: true,
    isCrossGroupRescue: false,
    origOwnerName: null,
    reason: 'Emergency',
    contextJson: null,
    createdAt: new Date('2026-12-30T10:00:00.000Z'),
    ...overrides,
  };
}

function createMockTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts_00000001',
    orderId: 'ord_00000001',
    slotKind: 'ONE_ON_ONE',
    studentProfileId: 'stu_mutated',
    actualStudentProfileId: 'stu_mutated',
    classId: null,
    originalTeacherId: 'tch_mutated',
    currentTeacherId: 'tch_mutated',
    lessonDate: '2099-01-01',
    slotStartAt: '23:00',
    slotEndAt: '23:30',
    lessonStartAt: new Date('2099-01-01T15:00:00.000Z'),
    lessonEndAt: new Date('2099-01-01T15:30:00.000Z'),
    status: 'SCHEDULED',
    leaveState: 'NONE',
    ...overrides,
  } as TimeslotRecord;
}

function createFakeCacheService(): jest.Mocked<
  Pick<
    EntityDisplayCacheService,
    'getTeacherDisplayByIds' | 'getStudentDisplayByIds' | 'getClassDisplayByIds' | 'getMonitorDisplayByIds'
  >
> {
  return {
    getTeacherDisplayByIds: jest.fn(async (ids: readonly string[]) => {
      const map = new Map();
      for (const id of ids) {
        if (id === 'tch_00000001') {
          map.set(id, { id, displayName: 'David (Resigned)', accountId: null, monitorProfileId: 'mon_current' });
        } else if (id === 'tch_00000002') {
          map.set(id, { id, displayName: 'Emma', accountId: 'acc_t2', monitorProfileId: 'mon_2' });
        } else if (id === 'tch_legacy01') {
          map.set(id, { id, displayName: 'LegacySub', accountId: null, monitorProfileId: 'mon_2' });
        }
      }
      return map;
    }),
    getStudentDisplayByIds: jest.fn(async (ids: readonly string[]) => {
      const map = new Map();
      for (const id of ids) {
        if (id === 'stu_00000001') {
          map.set(id, { id, canonicalEnglishName: 'AliceZ12', isTrial: false });
        } else if (id === 'stu_00000002') {
          map.set(id, { id, canonicalEnglishName: 'BobK08', isTrial: false });
        }
      }
      return map;
    }),
    getClassDisplayByIds: jest.fn(async (ids: readonly string[]) => {
      const map = new Map();
      for (const id of ids) {
        if (id === 'cls_00000001') {
          map.set(id, { id, className: 'Phonics Level 1', shortName: 'PL1' });
        }
      }
      return map;
    }),
    getMonitorDisplayByIds: jest.fn(async (_ids: readonly string[]) => new Map()),
  };
}

describe('OperationRecordQueryService', () => {
  const adminActor: AttendanceActorContext = {
    accountId: 'acc_admin_01',
    accountName: 'Admin',
    role: 'ADMIN',
  };
  const monitorActor: AttendanceActorContext = {
    accountId: 'acc_mon_0001',
    accountName: 'Monitor Alpha',
    role: 'MONITOR',
    monitorProfileId: 'mon_0001',
  };

  it('covers all 24 active action codes across 4 categories with zero SCHEDULE_BATCH', () => {
    const allCodes = OPERATION_RECORD_CATEGORIES.flatMap(
      (cat) => OPERATION_RECORD_CATEGORY_ACTION_TYPES[cat]
    );
    expect(allCodes).not.toContain('SCHEDULE_BATCH');
    expect(new Set(allCodes).size).toBe(allCodes.length);
    expect(allCodes).toHaveLength(24);
    expect(OPERATION_RECORD_CATEGORY_ACTION_TYPES.LEAVE_RESCHEDULE).toContain('TEACHER_LEAVE_PROXY');
    expect(OPERATION_RECORD_CATEGORY_ACTION_TYPES.SUBSTITUTION).toContain('ONE_STEP_LEAVE_ONLY');
    expect(OPERATION_RECORD_CATEGORY_ACTION_TYPES.SUBSTITUTION).toContain('PARENT_PENDING_RELEASE');
    expect(OPERATION_RECORD_CATEGORY_ACTION_TYPES.SCHEDULING).toEqual([
      'UNSCHEDULE_TO_POOL',
      'UNSCHEDULE_BATCH',
      'SLOT_LOCK',
      'SLOT_UNLOCK',
    ]);
  });

  it('resolves write-time snapshots even when timeslots row is null/overwritten and strips contextJson', async () => {
    const opMapper = new OperationRecordMapper();
    const tsMapper = new TimeslotMapper();
    const cache = createFakeCacheService();

    const rows: OperationRecordEntity[] = [
      createMockRecord({
        id: 'opr_unsched',
        actionType: 'UNSCHEDULE_TO_POOL',
        isCrossGroupRescue: true,
        origOwnerName: 'Zhang Monitor',
        contextJson: {
          timeslotId: 'ts_00000001',
          lessonDate: '2026-12-30',
          slotStartAt: '19:00',
          slotEndAt: '19:30',
          slotCount: 1,
          slotKind: 'ONE_ON_ONE',
          studentProfileId: 'stu_00000001',
          teacherId: 'tch_00000001',
          postStart: true,
        },
      }),
      createMockRecord({
        id: 'opr_move',
        actionType: 'SAME_TEACHER_MOVE',
        contextJson: {
          timeslotIds: ['ts_00000002'],
          origLessonDate: '2026-12-28',
          origSlotStartAt: '18:00',
          targetLessonDate: '2026-12-31',
          targetSlotStartAt: '20:00',
          slotCount: 2,
          classId: 'cls_00000001',
          teacherId: 'tch_00000001',
        },
      }),
      createMockRecord({
        id: 'opr_chg',
        actionType: 'CHANGE_STUDENT',
        contextJson: {
          timeslotId: 'ts_00000003',
          fromStudentProfileId: 'stu_00000001',
          toStudentProfileId: 'stu_00000002',
          lessonDate: '2026-12-29',
          slotStartAt: '19:30',
          teacherId: 'tch_00000001',
          isCrossFamily: true,
        },
      }),
    ];

    jest.spyOn(opMapper, 'list').mockResolvedValue(rows);
    jest.spyOn(opMapper, 'count').mockResolvedValue(rows.length);
    jest.spyOn(opMapper, 'listMonitorFacets').mockResolvedValue([]);
    jest.spyOn(tsMapper, 'findByIds').mockResolvedValue([
      createMockTimeslot({ id: 'ts_00000001' }),
      createMockTimeslot({ id: 'ts_00000002' }),
      createMockTimeslot({ id: 'ts_00000003' }),
    ]);

    const service = new OperationRecordQueryService({
      operationRecordMapper: opMapper,
      timeslotMapper: tsMapper,
      entityDisplayCacheService: cache as unknown as EntityDisplayCacheService,
    });

    const result = await service.listOperationRecords(adminActor, { page: 1, pageSize: 20 });
    expect(result.items).toHaveLength(3);

    // Raw contextJson must be stripped.
    for (const item of result.items) {
      expect(item).not.toHaveProperty('contextJson');
    }

    const [unsched, move, chg] = result.items;
    expect(unsched.isPostStart).toBe(true);
    expect(unsched.origOwnerName).toBe('Zhang Monitor');
    expect(unsched.display).toMatchObject({
      lessonDate: '2026-12-30',
      slotStartAt: '19:00',
      slotEndAt: '19:30',
      slotCount: 1,
      slotKind: 'ONE_ON_ONE',
      studentNickname: 'AliceZ12',
      teacherName: 'David (Resigned)',
      legacyFallbackText: null,
    });

    expect(move.isPostStart).toBe(false);
    expect(move.display).toMatchObject({
      lessonDate: '2026-12-28',
      slotStartAt: '18:00',
      targetDate: '2026-12-31',
      targetSlotStartAt: '20:00',
      slotCount: 2,
      className: 'Phonics Level 1',
      classShortName: 'PL1',
      teacherName: 'David (Resigned)',
    });

    expect(chg.display).toMatchObject({
      lessonDate: '2026-12-29',
      slotStartAt: '19:30',
      studentNickname: 'AliceZ12',
      targetStudentNickname: 'BobK08',
      isCrossFamily: true,
    });
    expect(chg.navigation).toEqual({
      timeslotId: 'ts_00000003',
      studentProfileId: 'stu_00000002',
      teacherId: 'tch_00000001',
      classId: null,
      lessonDate: '2026-12-29',
    });

    // Must never fabricate origOwnerName via monitor lookup.
    expect(cache.getMonitorDisplayByIds).not.toHaveBeenCalled();
  });

  it('refuses mutable timeslots fallback on legacy rows and supports legacy ASSIGN_SUB & UNSCHEDULE_TO_POOL regex', async () => {
    const opMapper = new OperationRecordMapper();
    const tsMapper = new TimeslotMapper();
    const cache = createFakeCacheService();

    const rows: OperationRecordEntity[] = [
      createMockRecord({
        id: 'opr_leg_leave',
        actionType: 'ONE_ON_ONE_LEAVE',
        detailSummary: 'Returned 1 slot(s)',
        isCrossGroupRescue: true,
        origOwnerName: null,
        contextJson: { timeslotIds: ['ts_00000001'] },
      }),
      createMockRecord({
        id: 'opr_leg_unsched',
        actionType: 'UNSCHEDULE_TO_POOL',
        detailSummary: 'Unscheduled ONE_ON_ONE timeslot 2026-12-25 14:30',
        contextJson: { timeslotId: 'ts_00000002' },
      }),
      createMockRecord({
        id: 'opr_leg_sub',
        actionType: 'ASSIGN_SUB',
        detailSummary: 'Assigned substitute tch_legacy01 to timeslot ts_00000003',
        contextJson: { timeslotId: 'ts_00000003' },
      }),
    ];

    jest.spyOn(opMapper, 'list').mockResolvedValue(rows);
    jest.spyOn(opMapper, 'count').mockResolvedValue(rows.length);
    jest.spyOn(opMapper, 'listMonitorFacets').mockResolvedValue([]);
    jest.spyOn(tsMapper, 'findByIds').mockResolvedValue([
      createMockTimeslot({ id: 'ts_00000001', lessonDate: '2099-01-01', studentProfileId: 'stu_mutated' }),
      createMockTimeslot({ id: 'ts_00000002', lessonDate: '2099-01-02' }),
      createMockTimeslot({ id: 'ts_00000003', lessonDate: '2026-12-26', slotStartAt: '10:00' }),
    ]);

    const service = new OperationRecordQueryService({
      operationRecordMapper: opMapper,
      timeslotMapper: tsMapper,
      entityDisplayCacheService: cache as unknown as EntityDisplayCacheService,
    });

    const result = await service.listOperationRecords(adminActor);
    const [leave, unsched, assignSub] = result.items;

    // Anti-tampering: MUST NOT read mutated 2099-01-01 or stu_mutated.
    expect(leave.display.lessonDate).toBeNull();
    expect(leave.display.studentNickname).toBeNull();
    expect(leave.display.legacyFallbackText).toBe('Returned 1 slot(s)');
    expect(leave.origOwnerName).toBeNull();
    expect(cache.getMonitorDisplayByIds).not.toHaveBeenCalled();

    // Legacy UNSCHEDULE_TO_POOL regex extracts unambiguous date/time/slotKind.
    expect(unsched.display.slotKind).toBe('ONE_ON_ONE');
    expect(unsched.display.lessonDate).toBe('2026-12-25');
    expect(unsched.display.slotStartAt).toBe('14:30');

    // Legacy ASSIGN_SUB extracts subTeacherId via regex and resolves display name.
    expect(assignSub.display.subTeacherName).toBe('LegacySub');
  });

  it('populates navigation.teacherId and navigation.lessonDate for single-slot calendar actions', async () => {
    const opMapper = new OperationRecordMapper();
    const tsMapper = new TimeslotMapper();
    const cache = createFakeCacheService();

    const actionTypes = [
      'SLOT_LOCK',
      'SLOT_UNLOCK',
      'TEACHER_LEAVE_PROXY',
      'TEACHER_LEAVE',
      'TEACHER_LEAVE_RESUME',
    ];
    const rows = actionTypes.map((actionType, idx) =>
      createMockRecord({
        id: `opr_nav_000${idx}`,
        actionType,
        responsibleTeacherId: 'tch_00000001',
        contextJson: {
          teacherId: 'tch_00000001',
          lessonDate: `2026-12-1${idx}`,
          slotStartAt: '19:00',
        },
      })
    );

    jest.spyOn(opMapper, 'list').mockResolvedValue(rows);
    jest.spyOn(opMapper, 'count').mockResolvedValue(rows.length);
    jest.spyOn(opMapper, 'listMonitorFacets').mockResolvedValue([]);
    jest.spyOn(tsMapper, 'findByIds').mockResolvedValue([]);

    const service = new OperationRecordQueryService({
      operationRecordMapper: opMapper,
      timeslotMapper: tsMapper,
      entityDisplayCacheService: cache as unknown as EntityDisplayCacheService,
    });

    const result = await service.listOperationRecords(adminActor);
    result.items.forEach((item, idx) => {
      expect(item.navigation.teacherId).toBe('tch_00000001');
      expect(item.navigation.lessonDate).toBe(`2026-12-1${idx}`);
    });
  });

  it('enforces monitor IDOR scoping and skips monitorFacets for monitors', async () => {
    const opMapper = new OperationRecordMapper();
    const listSpy = jest.spyOn(opMapper, 'list').mockResolvedValue([]);
    jest.spyOn(opMapper, 'count').mockResolvedValue(0);
    const facetSpy = jest.spyOn(opMapper, 'listMonitorFacets').mockResolvedValue([]);

    const service = new OperationRecordQueryService({
      operationRecordMapper: opMapper,
      timeslotMapper: new TimeslotMapper(),
      entityDisplayCacheService: createFakeCacheService() as unknown as EntityDisplayCacheService,
    });

    const result = await service.listOperationRecords(monitorActor, { monitorId: 'acc_other' });
    expect(listSpy.mock.calls[0][0].operatorId).toBe('acc_mon_0001');
    expect(facetSpy).not.toHaveBeenCalled();
    expect(result.monitorFacets).toEqual([]);
  });
});

describe('SlotOverrideService cross-group origOwnerName', () => {
  it('persists origOwnerName from teacherOwnershipPort when isCrossGroupRescue is true', async () => {
    const mockClient = {} as PoolClient;
    const mockDb = {
      executeTx: jest.fn(async (fn: (client: PoolClient) => Promise<unknown>) => fn(mockClient)),
    } as unknown as DatabaseService;

    const slotOverrideMapper = new SlotOverrideMapper(mockDb);
    const occupancyMapper = new TeacherSlotOccupancyMapper(mockDb);
    const operationRecordMapper = new OperationRecordMapper(mockDb);

    jest.spyOn(slotOverrideMapper, 'findOneForUpdate').mockResolvedValue(null);
    jest.spyOn(occupancyMapper, 'findByTeacherInRange').mockResolvedValue([]);
    jest.spyOn(slotOverrideMapper, 'upsertOverride').mockResolvedValue({} as never);
    const appendSpy = jest.spyOn(operationRecordMapper, 'append').mockResolvedValue({} as never);

    const teacherScheduleQueryPort: TeacherScheduleQueryPort = {
      getScheduleContext: jest.fn(async () => ({
        teacherId: 'tch_other01',
        monitorProfileId: 'mon_other',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: null,
        currentPricePoints: null,
        pendingPriceSchedule: null,
        weeklyTemplate: {} as never,
      })),
    };

    const teacherOwnershipPort: TeacherOwnershipQueryPort = {
      getTeacherOwnership: jest.fn(async () => ({
        teacherId: 'tch_other01',
        monitorProfileId: 'mon_other',
        monitorDisplayName: 'Zhang Monitor',
        status: 'ACTIVE',
        resignationDate: null,
        displayName: 'David',
      })),
    };

    // Fixed now: 2026-12-30 18:00 UTC+8 (lesson at 19:00 UTC+8 => 1h < 3h rescue window).
    const fixedNowMs = Date.parse('2026-12-30T10:00:00.000Z');
    const service = new SlotOverrideService({
      db: mockDb,
      slotOverrideMapper,
      occupancyMapper,
      operationRecordMapper,
      teacherScheduleQueryPort,
      teacherOwnershipPort,
      now: () => fixedNowMs,
    });

    await service.applyAction(
      {
        teacherId: 'tch_other01',
        lessonDate: '2026-12-30',
        slotStartAt: '19:00',
        action: 'LEAVE',
        reason: 'Internet down',
      },
      {
        accountId: 'acc_mon_0001',
        accountName: 'Li Monitor',
        role: 'MONITOR',
        monitorProfileId: 'mon_0001',
      }
    );

    expect(teacherOwnershipPort.getTeacherOwnership).toHaveBeenCalledWith('tch_other01', mockClient);
    expect(appendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'TEACHER_LEAVE_PROXY',
        isCrossGroupRescue: true,
        origOwnerName: 'Zhang Monitor',
      }),
      mockClient
    );
  });
});
