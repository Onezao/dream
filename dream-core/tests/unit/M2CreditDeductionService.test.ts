/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  CreditDeductionMapper,
  CreditDeductionOrderSliceMapper,
  CreditDeductionProofMapper,
  CreditDeductionRecord,
  CreditDeductionService,
  EntityStateLogMapper,
  MonitorProfileMapper,
  OrderActorContext,
  StudentProfileMapper,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
  TimeslotRecord,
} from '../../src/index.js';
import type { StudentProfileRecord } from '../../src/types/studentProfile.types.js';

function createMockDb(): { db: DatabaseService; client: PoolClient } {
  const client = { query: jest.fn() } as unknown as PoolClient;
  const db = {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
  } as unknown as DatabaseService;
  return { db, client };
}

function makeStudent(overrides: Partial<StudentProfileRecord> = {}): StudentProfileRecord {
  return {
    id: 'stu000000001',
    accountId: 'accParent001',
    status: 'ACTIVE',
    realName: 'Alice Zhang',
    englishName: 'Alice',
    surnameInitial: 'Z',
    age: 8,
    nickname: 'AliceZ',
    nicknameSuffix: '',
    gender: 'female',
    birthDate: '2018-01-01',
    avatarKey: null,
    preferredCourseTypeIds: [],
    archiveReasonType: null,
    preferredScheduleSlots: [],
    studentNote: '',
    noteVersion: 0,
    schedulePrefVersion: 0,
    trialOwnerMonitorId: null,
    trialContact: null,
    contactInfo: '13800138000',
    classinQrKey: null,
    claimedAt: null,
    archivedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    lastTrialTsSettledAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts0000000001',
    slotKind: 'ONE_ON_ONE',
    status: 'UNSCHEDULED',
    orderId: 'ord000000001',
    studentProfileId: 'stu000000001',
    classId: null,
    holderAccountId: 'accMonitor01',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: null,
    cancelledReason: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

function makeDeduction(overrides: Partial<CreditDeductionRecord> = {}): CreditDeductionRecord {
  return {
    id: 'ded000000001',
    deductionKind: 'ONE_ON_ONE_MANUAL',
    studentProfileId: 'stu000000001',
    classId: null,
    sourceTag: null,
    totalLessons: 2,
    totalPoints: 200,
    financeRemark: 'Parent requested refund',
    detailJson: [],
    operatorAccountId: 'accMonitor01',
    isAdminFallback: false,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

const parentActor: OrderActorContext = { accountId: 'accParent001', role: 'PARENT' };
const monitorActor: OrderActorContext = { accountId: 'accMonitor01', role: 'MONITOR' };
const adminActor: OrderActorContext = { accountId: 'accAdmin0001', role: 'ADMIN' };

describe('CreditDeductionService', () => {
  it('previewDeduction returns blocking flag and unscheduled summary groups for authorized monitor', async () => {
    const timeslotMapper = {
      hasHeldOneOnOneTimeslotForStudent: jest.fn().mockResolvedValue(true),
      hasFutureScheduledByStudent: jest.fn().mockResolvedValue(false),
      listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([
        {
          priceTierPoints: 100,
          extraPrepFeePoints: 0,
          holderAccountId: 'accMonitor01',
          lessonCount: 4,
          totalPoints: 400,
        },
      ]),
    } as unknown as TimeslotMapper;

    const service = new CreditDeductionService({ timeslotMapper });
    const preview = await service.previewDeduction('stu000000001', monitorActor);

    expect(preview.hasBlockingFutureSlots).toBe(false);
    expect(preview.groups).toHaveLength(1);
    expect(preview.groups[0].lessonCount).toBe(4);
  });

  it('previewDeduction allows monitor with dynamic association and rejects unauthorized monitor or parent', async () => {
    const timeslotMapper = {
      hasHeldOneOnOneTimeslotForStudent: jest.fn().mockResolvedValue(false),
      hasFutureScheduledByStudent: jest.fn().mockResolvedValue(false),
      listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([]),
    } as unknown as TimeslotMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({ id: 'mp0000000001', status: 'ACTIVE' }),
    } as unknown as MonitorProfileMapper;
    const studentProfileMapper = {
      hasMonitorDynamicAccess: jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
    } as unknown as StudentProfileMapper;

    const service = new CreditDeductionService({
      timeslotMapper,
      monitorProfileMapper,
      studentProfileMapper,
    });

    // Authorized via dynamic association
    const dynamicOk = await service.previewDeduction('stu000000001', monitorActor);
    expect(dynamicOk.studentProfileId).toBe('stu000000001');

    // Unauthorized monitor -> 403 FORBIDDEN_STUDENT_ACCESS
    await expect(service.previewDeduction('stu000000001', monitorActor)).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN_STUDENT_ACCESS',
    });

    // Parent -> 403 FORBIDDEN_STUDENT_ACCESS
    await expect(service.previewDeduction('stu000000001', parentActor)).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN_STUDENT_ACCESS',
    });

    // Admin -> always allowed without monitor checks
    const adminOk = await service.previewDeduction('stu000000001', adminActor);
    expect(adminOk.studentProfileId).toBe('stu000000001');
  });

  it('rejects manual deduction when blind two-factor confirmation fails', async () => {
    const { db } = createMockDb();
    const studentProfileMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
    } as unknown as StudentProfileMapper;

    const service = new CreditDeductionService({ db, studentProfileMapper });

    await expect(
      service.createManualDeduction(monitorActor, {
        studentProfileId: 'stu000000001',
        groups: [
          {
            priceTierPoints: 100,
            extraPrepFeePoints: 0,
            holderId: 'accMonitor01',
            lessonCount: 2,
          },
        ],
        financeRemark: 'Refund',
        confirmNickname: 'WrongName',
        confirmTotalLessons: 2,
      })
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'DEDUCTION_CONFIRM_MISMATCH' });
  });

  it('rejects manual deduction when future scheduled lessons exist', async () => {
    const { db } = createMockDb();
    const studentProfileMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
    } as unknown as StudentProfileMapper;
    const timeslotMapper = {
      hasFutureScheduledByStudent: jest.fn().mockResolvedValue(true),
    } as unknown as TimeslotMapper;

    const service = new CreditDeductionService({ db, studentProfileMapper, timeslotMapper });

    await expect(
      service.createManualDeduction(monitorActor, {
        studentProfileId: 'stu000000001',
        groups: [
          {
            priceTierPoints: 100,
            extraPrepFeePoints: 0,
            holderId: 'accMonitor01',
            lessonCount: 2,
          },
        ],
        financeRemark: 'Refund',
        confirmNickname: 'AliceZ',
        confirmTotalLessons: 2,
      })
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'DEDUCTION_FUTURE_SLOTS_BLOCKING' });
  });

  it('blocks monitor from deducting another holder and requires proof for admin fallback', async () => {
    const { db } = createMockDb();
    const service = new CreditDeductionService({ db });

    await expect(
      service.createManualDeduction(monitorActor, {
        studentProfileId: 'stu000000001',
        groups: [
          {
            priceTierPoints: 100,
            extraPrepFeePoints: 0,
            holderId: 'accMonitor02',
            lessonCount: 1,
          },
        ],
        financeRemark: 'Refund',
        confirmNickname: 'AliceZ',
        confirmTotalLessons: 1,
      })
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'DEDUCTION_HOLDER_FORBIDDEN' });

    await expect(
      service.createManualDeduction(adminActor, {
        studentProfileId: 'stu000000001',
        groups: [
          {
            priceTierPoints: 100,
            extraPrepFeePoints: 0,
            holderId: 'accMonitor02',
            lessonCount: 1,
          },
        ],
        financeRemark: 'Admin fallback refund',
        confirmNickname: 'AliceZ',
        confirmTotalLessons: 1,
        proofKeys: [],
      })
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'DEDUCTION_PROOF_REQUIRED' });
  });

  it('executes admin fallback deduction with proof, cancelling TS and writing slices/proofs/logs', async () => {
    const { db, client } = createMockDb();
    const studentProfileMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
    } as unknown as StudentProfileMapper;
    const lockedSlots = [
      makeTimeslot({ id: 'ts1', holderAccountId: 'accMonitor02', totalPoints: 102 }),
      makeTimeslot({ id: 'ts2', holderAccountId: 'accMonitor02', totalPoints: 103 }),
    ];
    const timeslotMapper = {
      hasFutureScheduledByStudent: jest.fn().mockResolvedValue(false),
      lockUnscheduledForFifo: jest.fn().mockResolvedValue(lockedSlots),
      cancelByIds: jest.fn().mockResolvedValue(lockedSlots),
    } as unknown as TimeslotMapper;
    const creditDeductionMapper = {
      create: jest.fn().mockResolvedValue(
        makeDeduction({
          isAdminFallback: true,
          totalLessons: 2,
          totalPoints: 205,
          operatorAccountId: 'accAdmin0001',
        })
      ),
    } as unknown as CreditDeductionMapper;
    const sliceMapper = {
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CreditDeductionOrderSliceMapper;
    const proofMapper = {
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CreditDeductionProofMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;
    const auditLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as AuditLogMapper;

    const service = new CreditDeductionService({
      db,
      studentProfileMapper,
      timeslotMapper,
      creditDeductionMapper,
      sliceMapper,
      proofMapper,
      entityStateLogMapper,
      auditLogMapper,
    });

    const deduction = await service.createManualDeduction(adminActor, {
      studentProfileId: 'stu000000001',
      groups: [
        {
          priceTierPoints: 100,
          extraPrepFeePoints: 0,
          holderId: 'accMonitor02',
          lessonCount: 2,
        },
      ],
      financeRemark: 'Admin fallback refund',
      confirmNickname: 'AliceZ',
      confirmTotalLessons: 2,
      proofKeys: ['private/dream/refunds/proofs/p1.webp'],
    });

    expect(deduction.totalPoints).toBe(205);
    expect(deduction.isAdminFallback).toBe(true);
    expect(timeslotMapper.cancelByIds).toHaveBeenCalledWith(['ts1', 'ts2'], 'DEDUCTION', client);
    expect(sliceMapper.bulkInsert).toHaveBeenCalledWith(
      'ded000000001',
      [
        {
          orderId: 'ord000000001',
          holderAccountId: 'accMonitor02',
          lessonCount: 2,
          points: 205,
        },
      ],
      client
    );
    expect(proofMapper.bulkInsert).toHaveBeenCalledWith(
      'ded000000001',
      ['private/dream/refunds/proofs/p1.webp'],
      client
    );
  });

  it('deductForGroupDissolve voids UNSCHEDULED and SCHEDULED GROUP timeslots, releases occupancies, and groups detailJson by holderAccountId', async () => {
    const { client } = createMockDb();
    const unscheduledSlot = makeTimeslot({
      id: 'tsG1',
      slotKind: 'GROUP',
      status: 'UNSCHEDULED',
      studentProfileId: null,
      classId: 'cls000000001',
      holderAccountId: 'accMonitor02',
      priceTierPoints: null,
      totalPoints: 50,
    });
    const scheduledSlot = makeTimeslot({
      id: 'tsG2',
      slotKind: 'GROUP',
      status: 'SCHEDULED',
      studentProfileId: null,
      classId: 'cls000000001',
      holderAccountId: 'accMonitor01',
      priceTierPoints: null,
      totalPoints: 50,
    });
    const timeslotMapper = {
      lockUncompletedGroupByClass: jest.fn().mockResolvedValue([unscheduledSlot, scheduledSlot]),
      cancelByIds: jest.fn().mockResolvedValue([{ ...unscheduledSlot, status: 'CANCELLED' }]),
      cancelScheduledByIds: jest.fn().mockResolvedValue([{ ...scheduledSlot, status: 'CANCELLED' }]),
    } as unknown as TimeslotMapper;
    const teacherSlotOccupancyMapper = {
      deleteByTimeslotIds: jest.fn().mockResolvedValue(1),
    } as unknown as TeacherSlotOccupancyMapper;
    const creditDeductionMapper = {
      create: jest.fn().mockImplementation(async (input) =>
        makeDeduction({
          deductionKind: input.deductionKind,
          studentProfileId: null,
          classId: input.classId,
          sourceTag: input.sourceTag,
          totalLessons: input.totalLessons,
          totalPoints: input.totalPoints,
          detailJson: input.detailJson,
        })
      ),
    } as unknown as CreditDeductionMapper;
    const sliceMapper = {
      bulkInsert: jest.fn().mockResolvedValue([]),
    } as unknown as CreditDeductionOrderSliceMapper;
    const entityStateLogMapper = {
      append: jest.fn().mockResolvedValue({}),
    } as unknown as EntityStateLogMapper;

    const service = new CreditDeductionService({
      timeslotMapper,
      teacherSlotOccupancyMapper,
      creditDeductionMapper,
      sliceMapper,
      entityStateLogMapper,
    });

    const res = await service.deductForGroupDissolve(client, {
      classId: 'cls000000001',
      sourceTag: 'DISSOLVE_REFUND',
      financeRemark: 'Group class dissolved early',
      operatorAccountId: 'accMonitor01',
    });

    expect(res?.deductionKind).toBe('GROUP_CLASS_DISSOLVE');
    expect(res?.futureScheduledCount).toBe(1);
    expect(res?.unscheduledCount).toBe(1);
    expect(res?.totalLessons).toBe(2);
    expect(res?.totalPoints).toBe(100);
    expect(res?.detailJson.map((d) => d.holderAccountId)).toEqual(['accMonitor01', 'accMonitor02']);
    expect(timeslotMapper.cancelByIds).toHaveBeenCalledWith(['tsG1'], 'CLASS_DISSOLVE', client);
    expect(teacherSlotOccupancyMapper.deleteByTimeslotIds).toHaveBeenCalledWith(['tsG2'], client);
    expect(timeslotMapper.cancelScheduledByIds).toHaveBeenCalledWith(
      ['tsG2'],
      'CLASS_DISSOLVE',
      client
    );
    expect(entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        contextJson: expect.objectContaining({
          futureScheduledCount: 1,
          unscheduledCount: 1,
        }),
      }),
      client
    );
  });

  it('syncDeductions returns Pattern D1 keyset page and enforces role-based IDOR scoping', async () => {
    const d1 = makeDeduction({ id: 'ded1', createdAt: new Date('2026-12-01T01:00:00Z') });
    const d2 = makeDeduction({ id: 'ded2', createdAt: new Date('2026-12-01T02:00:00Z') });
    const creditDeductionMapper = {
      syncKeyset: jest.fn().mockResolvedValue([d1, d2]),
    } as unknown as CreditDeductionMapper;

    const service = new CreditDeductionService({
      creditDeductionMapper,
      now: () => new Date('2026-12-01T03:00:00Z').getTime(),
    });

    const page = await service.syncDeductions({ limit: 1 }, adminActor);
    expect(page.items).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toEqual({ ts: '2026-12-01T01:00:00.000Z', id: 'ded1' });
    expect(page.serverTime).toBe('2026-12-01T03:00:00.000Z');
    expect(creditDeductionMapper.syncKeyset).toHaveBeenCalledWith({
      cursorTs: undefined,
      cursorId: undefined,
      limitPlusOne: 2,
      studentProfileId: undefined,
    });

    // PARENT is strictly scoped to their own students' ONE_ON_ONE_MANUAL deductions
    await service.syncDeductions({ limit: 50, studentProfileId: 'stu000000001' }, parentActor);
    expect(creditDeductionMapper.syncKeyset).toHaveBeenLastCalledWith({
      cursorTs: undefined,
      cursorId: undefined,
      limitPlusOne: 51,
      studentProfileId: 'stu000000001',
      deductionKind: 'ONE_ON_ONE_MANUAL',
      parentAccountId: 'accParent001',
    });

    // MONITOR is strictly scoped to deductions where they are operator or slice holder
    await service.syncDeductions({ limit: 50 }, monitorActor);
    expect(creditDeductionMapper.syncKeyset).toHaveBeenLastCalledWith({
      cursorTs: undefined,
      cursorId: undefined,
      limitPlusOne: 51,
      studentProfileId: undefined,
      holderAccountId: 'accMonitor01',
    });
  });

  it('CreditDeductionMapper.syncKeyset builds parameterized SQL for parentAccountId and holderAccountId', async () => {
    const executeQuery = jest.fn().mockResolvedValue([]);
    const db = { executeQuery } as unknown as DatabaseService;
    const mapper = new CreditDeductionMapper(db);

    await mapper.syncKeyset({
      limitPlusOne: 51,
      studentProfileId: 'stu000000001',
      deductionKind: 'ONE_ON_ONE_MANUAL',
      parentAccountId: 'accParent001',
    });

    expect(executeQuery).toHaveBeenCalledTimes(1);
    const [parentSql, parentParams] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(parentSql).toContain('cd.student_profile_id = $1');
    expect(parentSql).toContain('cd.deduction_kind = $2');
    expect(parentSql).toContain('FROM dream.student_profiles sp');
    expect(parentSql).toContain('sp.account_id = $3');
    expect(parentParams).toEqual(['stu000000001', 'ONE_ON_ONE_MANUAL', 'accParent001', 51]);

    executeQuery.mockClear();
    await mapper.syncKeyset({
      limitPlusOne: 51,
      holderAccountId: 'accMonitor01',
    });

    expect(executeQuery).toHaveBeenCalledTimes(1);
    const [holderSql, holderParams] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(holderSql).toContain('cd.operator_account_id = $1');
    expect(holderSql).toContain('FROM dream.credit_deduction_order_slices cdo');
    expect(holderSql).toContain('cdo.holder_account_id = $1');
    expect(holderParams).toEqual(['accMonitor01', 51]);
  });
});
