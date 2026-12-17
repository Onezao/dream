/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  AdminAccountMapper,
  type AdminAccountPort,
  AuditLogMapper,
  ClassMapper,
  CourseOrderMapper,
  CreditDeductionMapper,
  CreditDeductionOrderSliceMapper,
  CreditDeductionProofMapper,
  CreditDeductionRecord,
  CreditDeductionService,
  CreateCreditDeductionSchema,
  EntityDisplayCacheService,
  EntityStateLogMapper,
  MonitorProfileMapper,
  type M4NotificationPort,
  OrderActorContext,
  StudentProfileMapper,
  TeacherProfileMapper,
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

function createAdminFallbackHarness(options: { permanentMasterId?: string } = {}) {
  const { db, client } = createMockDb();
  const permanentMasterId = options.permanentMasterId ?? 'accMaster001';
  const slotById = new Map<string, TimeslotRecord>();

  const studentProfileMapper = {
    findByIdForUpdate: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
  } as unknown as StudentProfileMapper;
  const timeslotMapper = {
    hasFutureScheduledByStudent: jest.fn().mockResolvedValue(false),
    lockUnscheduledForFifo: jest
      .fn()
      .mockImplementation(async (_sid: string, _tier: number, _prep: number, holder: string) => {
        const slot = makeTimeslot({
          id: `ts-${holder}`,
          holderAccountId: holder,
          totalPoints: 100,
        });
        slotById.set(slot.id, slot);
        return [slot];
      }),
    cancelByIds: jest
      .fn()
      .mockImplementation(async (ids: string[]) => ids.map((id) => slotById.get(id)!)),
  } as unknown as TimeslotMapper;
  const monitorProfileMapper = {
    findByAccountId: jest.fn().mockImplementation(async (accountId: string) => ({
      id: `mp-${accountId}`,
      accountId,
      displayName: `Monitor ${accountId}`,
      status: 'ACTIVE',
    })),
  } as unknown as MonitorProfileMapper;
  const creditDeductionMapper = {
    create: jest.fn().mockImplementation(async (input) =>
      makeDeduction({
        id: 'ded000000001',
        isAdminFallback: input.isAdminFallback,
        totalLessons: input.totalLessons,
        totalPoints: input.totalPoints,
        operatorAccountId: adminActor.accountId,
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

  const handle = {
    notificationIds: ['n1', 'n2'],
    recipientAccountIds: [],
    emailPayloads: [],
    flushed: false,
  };
  const m4NotificationPort = {
    isReady: jest.fn().mockReturnValue(true),
    enqueueInTx: jest.fn().mockResolvedValue(handle),
    flushPostCommit: jest.fn().mockResolvedValue(undefined),
  } as unknown as M4NotificationPort & {
    enqueueInTx: jest.Mock;
    flushPostCommit: jest.Mock;
  };
  const adminAccountPort = {
    getPermanentMasterAdminAccountId: jest.fn().mockResolvedValue(permanentMasterId),
  } as unknown as AdminAccountPort & { getPermanentMasterAdminAccountId: jest.Mock };

  const service = new CreditDeductionService({
    db,
    studentProfileMapper,
    timeslotMapper,
    monitorProfileMapper,
    creditDeductionMapper,
    sliceMapper,
    proofMapper,
    entityStateLogMapper,
    auditLogMapper,
    m4NotificationPort,
    adminAccountPort,
  });

  return {
    service,
    client,
    handle,
    m4NotificationPort,
    adminAccountPort,
  };
}

function buildAdminFallbackInput(holders: string[], totalLessons: number) {
  return {
    studentProfileId: 'stu000000001',
    groups: holders.map((holderId) => ({
      priceTierPoints: 100,
      extraPrepFeePoints: 0 as const,
      holderId,
      lessonCount: 1,
    })),
    financeRemark: 'Admin fallback refund',
    confirmNickname: 'AliceZ',
    confirmTotalLessons: totalLessons,
    proofKeys: ['private/dream/refunds/proofs/p1.webp'],
  };
}

describe('CreditDeductionService', () => {
  it('previewDeduction returns holder names, actor ownership, fallback flags, and blocking slots', async () => {
    const rawBlockingSlots = [
      {
        timeslotId: 'ts0000000009',
        lessonDate: '2026-12-20',
        startTime: '09:00',
        endTime: '10:00',
        teacherId: 'tp_1',
      },
    ];
    const expectedBlockingSlots = [
      {
        timeslotId: 'ts0000000009',
        lessonDate: '2026-12-20',
        startTime: '09:00',
        endTime: '10:00',
        teacherName: 'Teacher A',
        teacherMonitorName: 'Leo',
      },
    ];
    const timeslotMapper = {
      hasHeldOneOnOneTimeslotForStudent: jest.fn().mockResolvedValue(true),
      listFutureScheduledByStudent: jest.fn().mockResolvedValue(rawBlockingSlots),
      listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([
        {
          priceTierPoints: 100,
          extraPrepFeePoints: 0,
          holderAccountId: 'accMonitor01',
          lessonCount: 4,
          totalPoints: 400,
        },
        {
          priceTierPoints: 100,
          extraPrepFeePoints: 0,
          holderAccountId: 'accMonitor02',
          lessonCount: 2,
          totalPoints: 200,
        },
      ]),
    } as unknown as TimeslotMapper;
    const monitorProfileMapper = {
      findByAccountId: jest
        .fn()
        .mockImplementation(async (accountId: string) =>
          accountId === 'accMonitor02'
            ? { id: 'mp2', accountId, displayName: 'Leo Two', status: 'ACTIVE' }
            : null
        ),
    } as unknown as MonitorProfileMapper;
    const adminAccountMapper = {
      findByAccountId: jest.fn().mockResolvedValue({ displayName: 'Super Admin' }),
    } as unknown as AdminAccountMapper;
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
    } as unknown as StudentProfileMapper;

    const entityDisplayCacheService = {
      getTeacherDisplayByIds: jest.fn().mockResolvedValue(
        new Map([
          [
            'tp_1',
            {
              id: 'tp_1',
              displayName: 'Teacher A',
              accountId: 'accTeacher1',
              monitorProfileId: 'mp_1',
            },
          ],
        ])
      ),
      getMonitorDisplayByIds: jest.fn().mockResolvedValue(
        new Map([['mp_1', { id: 'mp_1', displayName: 'Leo' }]])
      ),
    } as unknown as EntityDisplayCacheService;

    const service = new CreditDeductionService({
      timeslotMapper,
      monitorProfileMapper,
      adminAccountMapper,
      studentProfileMapper,
      entityDisplayCacheService,
    });
    const preview = await service.previewDeduction('stu000000001', adminActor);

    expect(preview.studentProfileId).toBe('stu000000001');
    expect(preview.studentCanonicalName).toBe('AliceZ');
    expect(preview.hasBlockingFutureSlots).toBe(true);
    expect(preview.blockingFutureSlots).toEqual(expectedBlockingSlots);
    expect(entityDisplayCacheService.getTeacherDisplayByIds).toHaveBeenCalledWith(['tp_1']);
    expect(entityDisplayCacheService.getMonitorDisplayByIds).toHaveBeenCalledWith(['mp_1']);
    expect(preview.groups).toHaveLength(2);
    expect(preview.groups[0]).toMatchObject({
      holderAccountId: 'accMonitor01',
      holderDisplayName: 'Super Admin',
      isOwnedByActor: false,
      requiresAdminFallbackProof: false,
    });
    expect(preview.groups[1]).toMatchObject({
      holderAccountId: 'accMonitor02',
      holderDisplayName: 'Leo Two',
      isOwnedByActor: false,
      requiresAdminFallbackProof: true,
    });
    expect(timeslotMapper.listFutureScheduledByStudent).toHaveBeenCalledWith(
      'stu000000001',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)
    );

    const monitorPreview = await service.previewDeduction('stu000000001', monitorActor);
    expect(monitorPreview.groups[0]).toMatchObject({
      holderAccountId: 'accMonitor01',
      isOwnedByActor: true,
      requiresAdminFallbackProof: false,
    });
  });

  it('previewDeduction falls back to teacherProfileMapper and monitorProfileMapper when EntityDisplayCacheService is omitted', async () => {
    const timeslotMapper = {
      hasHeldOneOnOneTimeslotForStudent: jest.fn().mockResolvedValue(true),
      listFutureScheduledByStudent: jest.fn().mockResolvedValue([
        {
          timeslotId: 'ts0000000010',
          lessonDate: '2026-12-21',
          startTime: '10:00',
          endTime: '11:00',
          teacherId: 'tp_2',
        },
        {
          timeslotId: 'ts0000000011',
          lessonDate: '2026-12-22',
          startTime: '11:00',
          endTime: '12:00',
          teacherId: null,
        },
      ]),
      listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([]),
    } as unknown as TimeslotMapper;
    const teacherProfileMapper = {
      findByIds: jest.fn().mockResolvedValue(
        new Map([
          [
            'tp_2',
            {
              id: 'tp_2',
              displayName: 'Teacher B',
              monitorProfileId: 'mp_2',
            },
          ],
        ])
      ),
    } as unknown as TeacherProfileMapper;
    const monitorProfileMapper = {
      findByIds: jest.fn().mockResolvedValue(
        new Map([['mp_2', { id: 'mp_2', displayName: 'Monitor May' }]])
      ),
    } as unknown as MonitorProfileMapper;
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
    } as unknown as StudentProfileMapper;

    const service = new CreditDeductionService({
      timeslotMapper,
      teacherProfileMapper,
      monitorProfileMapper,
      studentProfileMapper,
    });
    const preview = await service.previewDeduction('stu000000001', adminActor);

    expect(teacherProfileMapper.findByIds).toHaveBeenCalledWith(['tp_2']);
    expect(monitorProfileMapper.findByIds).toHaveBeenCalledWith(['mp_2']);
    expect(preview.blockingFutureSlots).toEqual([
      {
        timeslotId: 'ts0000000010',
        lessonDate: '2026-12-21',
        startTime: '10:00',
        endTime: '11:00',
        teacherName: 'Teacher B',
        teacherMonitorName: 'Monitor May',
      },
      {
        timeslotId: 'ts0000000011',
        lessonDate: '2026-12-22',
        startTime: '11:00',
        endTime: '12:00',
        teacherName: '',
        teacherMonitorName: '',
      },
    ]);
  });

  it('previewDeduction returns empty groups and slots for a student with no assets', async () => {
    const timeslotMapper = {
      hasHeldOneOnOneTimeslotForStudent: jest.fn().mockResolvedValue(true),
      listFutureScheduledByStudent: jest.fn().mockResolvedValue([]),
      listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([]),
    } as unknown as TimeslotMapper;
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
    } as unknown as StudentProfileMapper;

    const service = new CreditDeductionService({ timeslotMapper, studentProfileMapper });
    const preview = await service.previewDeduction('stu000000001', monitorActor);

    expect(preview.studentCanonicalName).toBe('AliceZ');
    expect(preview.hasBlockingFutureSlots).toBe(false);
    expect(preview.blockingFutureSlots).toEqual([]);
    expect(preview.groups).toEqual([]);
  });

  it('previewDeduction rejects unknown student profiles with STUDENT_NOT_FOUND', async () => {
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(null),
    } as unknown as StudentProfileMapper;

    const service = new CreditDeductionService({ studentProfileMapper });

    await expect(service.previewDeduction('stu000000404', adminActor)).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'STUDENT_NOT_FOUND',
    });
  });

  it('previewDeduction allows monitor with dynamic association and rejects unauthorized monitor or parent', async () => {
    const timeslotMapper = {
      hasHeldOneOnOneTimeslotForStudent: jest.fn().mockResolvedValue(false),
      listFutureScheduledByStudent: jest.fn().mockResolvedValue([]),
      listUnscheduledSummaryByStudent: jest.fn().mockResolvedValue([]),
    } as unknown as TimeslotMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({ id: 'mp0000000001', status: 'ACTIVE' }),
    } as unknown as MonitorProfileMapper;
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(makeStudent()),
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

    expect(timeslotMapper.hasFutureScheduledByStudent).toHaveBeenCalledWith(
      'stu000000001',
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      expect.anything()
    );
  });

  it('blocks monitor from deducting another holder and requires proof only when the holder has a monitor profile', async () => {
    const { db } = createMockDb();
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({
        id: 'mp0000000002',
        accountId: 'accMonitor02',
        displayName: 'Leo Two',
        status: 'ACTIVE',
      }),
    } as unknown as MonitorProfileMapper;
    const service = new CreditDeductionService({ db, monitorProfileMapper });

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

  it('does not require fallback proof for platform-held or self-held groups', async () => {
    const { db } = createMockDb();
    const studentProfileMapper = {
      findByIdForUpdate: jest.fn().mockResolvedValue(makeStudent({ nickname: 'AliceZ' })),
    } as unknown as StudentProfileMapper;
    const timeslotMapper = {
      hasFutureScheduledByStudent: jest.fn().mockResolvedValue(false),
      lockUnscheduledForFifo: jest
        .fn()
        .mockResolvedValue([makeTimeslot({ id: 'tsPlatform', holderAccountId: 'accPlatform1' })]),
      cancelByIds: jest
        .fn()
        .mockResolvedValue([makeTimeslot({ id: 'tsPlatform', holderAccountId: 'accPlatform1' })]),
    } as unknown as TimeslotMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(null),
    } as unknown as MonitorProfileMapper;
    const creditDeductionMapper = {
      create: jest.fn().mockImplementation(async (input) =>
        makeDeduction({
          isAdminFallback: input.isAdminFallback,
          totalLessons: input.totalLessons,
          totalPoints: input.totalPoints,
          operatorAccountId: adminActor.accountId,
        })
      ),
    } as unknown as CreditDeductionMapper;
    const sliceMapper = { bulkInsert: jest.fn().mockResolvedValue([]) } as unknown as CreditDeductionOrderSliceMapper;
    const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as EntityStateLogMapper;
    const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;

    const service = new CreditDeductionService({
      db,
      studentProfileMapper,
      timeslotMapper,
      monitorProfileMapper,
      creditDeductionMapper,
      sliceMapper,
      entityStateLogMapper,
      auditLogMapper,
    });

    const deduction = await service.createManualDeduction(adminActor, {
      studentProfileId: 'stu000000001',
      groups: [
        {
          priceTierPoints: 100,
          extraPrepFeePoints: 0,
          holderId: 'accPlatform1',
          lessonCount: 1,
        },
      ],
      financeRemark: 'Platform-held refund',
      confirmNickname: 'AliceZ',
      confirmTotalLessons: 1,
      proofKeys: [],
    });

    expect(deduction.isAdminFallback).toBe(false);
    expect(creditDeductionMapper.create).toHaveBeenCalledWith(
      expect.objectContaining({ isAdminFallback: false }),
      expect.anything()
    );

    const selfHeld = await service.createManualDeduction(adminActor, {
      studentProfileId: 'stu000000001',
      groups: [
        {
          priceTierPoints: 100,
          extraPrepFeePoints: 0,
          holderId: adminActor.accountId,
          lessonCount: 1,
        },
      ],
      financeRemark: 'Self-held refund',
      confirmNickname: 'AliceZ',
      confirmTotalLessons: 1,
      proofKeys: [],
    });
    expect(selfHeld.isAdminFallback).toBe(false);
  });

  it('rejects proof keys outside private/dream/refunds/proofs/ at schema validation', async () => {
    const base = {
      studentProfileId: 'stu000000001',
      groups: [
        { priceTierPoints: 100, extraPrepFeePoints: 0 as const, holderId: 'accMonitor01', lessonCount: 1 },
      ],
      financeRemark: 'Refund',
      confirmNickname: 'AliceZ',
      confirmTotalLessons: 1,
    };

    const invalid = CreateCreditDeductionSchema.safeParse({
      ...base,
      proofKeys: ['uploads/p1.webp'],
    });
    expect(invalid.success).toBe(false);

    const valid = CreateCreditDeductionSchema.safeParse({
      ...base,
      proofKeys: ['private/dream/refunds/proofs/p1.webp'],
    });
    expect(valid.success).toBe(true);

    const { db } = createMockDb();
    const service = new CreditDeductionService({ db });
    await expect(
      service.createManualDeduction(adminActor, {
        ...base,
        proofKeys: ['uploads/p1.webp'],
      })
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });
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
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({
        id: 'mp0000000002',
        accountId: 'accMonitor02',
        displayName: 'Leo Two',
        status: 'ACTIVE',
      }),
    } as unknown as MonitorProfileMapper;

    const service = new CreditDeductionService({
      db,
      studentProfileMapper,
      timeslotMapper,
      monitorProfileMapper,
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

  it('enqueues WARNING_YELLOW notices to fallback holders and CCs the permanent master admin', async () => {
    const harness = createAdminFallbackHarness();

    await harness.service.createManualDeduction(adminActor, buildAdminFallbackInput(['accMonitor02'], 1));

    expect(harness.m4NotificationPort.isReady).toHaveBeenCalled();
    expect(harness.m4NotificationPort.enqueueInTx).toHaveBeenCalledTimes(1);
    const [clientArg, items] = harness.m4NotificationPort.enqueueInTx.mock.calls[0] as [
      PoolClient,
      Array<Record<string, unknown>>,
    ];
    expect(clientArg).toBe(harness.client);
    expect(items).toHaveLength(2);

    expect(items[0]).toMatchObject({
      recipientAccountId: 'accMonitor02',
      businessView: 'MONITOR',
      controlledTag: 'REFUND_NOTICE',
      cardSurface: 'WARNING_YELLOW',
      sendEmail: true,
      targetEntityType: 'CREDIT_DEDUCTION',
      targetEntityId: 'ded000000001',
      dedupKey: 'DEDUCTION_ADMIN_FALLBACK:ded000000001:accMonitor02',
    });
    expect(items[0].titleZh).not.toBe(items[0].titleEn);
    expect(items[0].bodyZh).not.toBe(items[0].bodyEn);
    expect(items[0].bodyEn).toContain('ded000000001');
    expect(items[0].bodyEn).toContain('100 pts/lesson');
    expect(items[0].bodyEn).toContain('100 pts total');
    expect(items[1].titleZh).not.toBe(items[1].titleEn);

    expect(items[1]).toMatchObject({
      recipientAccountId: 'accMaster001',
      businessView: 'ADMIN',
      controlledTag: 'REFUND_NOTICE',
      cardSurface: 'WARNING_YELLOW',
      dedupKey: 'DEDUCTION_ADMIN_FALLBACK:ded000000001:accMaster001',
    });

    expect(harness.m4NotificationPort.flushPostCommit).toHaveBeenCalledWith(harness.handle);
  });

  it('does not CC the permanent master admin when the operator is the permanent master', async () => {
    const harness = createAdminFallbackHarness();
    const permanentAdminActor: OrderActorContext = {
      accountId: 'accAdmin0001',
      role: 'ADMIN',
      isPermanentMasterAdmin: true,
    };

    await harness.service.createManualDeduction(
      permanentAdminActor,
      buildAdminFallbackInput(['accMonitor02'], 1)
    );

    expect(harness.adminAccountPort.getPermanentMasterAdminAccountId).not.toHaveBeenCalled();
    const [, items] = harness.m4NotificationPort.enqueueInTx.mock.calls[0] as [
      PoolClient,
      Array<Record<string, unknown>>,
    ];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      recipientAccountId: 'accMonitor02',
      businessView: 'MONITOR',
    });
  });

  it('deduplicates recipients when the permanent master is also a fallback holder', async () => {
    const harness = createAdminFallbackHarness({ permanentMasterId: 'accMaster001' });

    await harness.service.createManualDeduction(
      adminActor,
      buildAdminFallbackInput(['accMonitor02', 'accMaster001'], 2)
    );

    const [, items] = harness.m4NotificationPort.enqueueInTx.mock.calls[0] as [
      PoolClient,
      Array<Record<string, unknown>>,
    ];
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.recipientAccountId)).toEqual([
      'accMonitor02',
      'accMaster001',
    ]);
    expect(items.filter((item) => item.businessView === 'ADMIN')).toHaveLength(0);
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
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue({
        id: 'mp0000000001',
        accountId: 'accMonitor01',
        displayName: 'Leo',
        status: 'ACTIVE',
      }),
    } as unknown as MonitorProfileMapper;

    const service = new CreditDeductionService({
      creditDeductionMapper,
      monitorProfileMapper,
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

    // MONITOR is scoped to deductions they operate/hold plus classes they currently own
    await service.syncDeductions({ limit: 50 }, monitorActor);
    expect(monitorProfileMapper.findByAccountId).toHaveBeenCalledWith('accMonitor01');
    expect(creditDeductionMapper.syncKeyset).toHaveBeenLastCalledWith({
      cursorTs: undefined,
      cursorId: undefined,
      limitPlusOne: 51,
      studentProfileId: undefined,
      holderAccountId: 'accMonitor01',
      classMonitorProfileId: 'mp0000000001',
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

    executeQuery.mockClear();
    await mapper.syncKeyset({
      limitPlusOne: 51,
      holderAccountId: 'accMonitor01',
      classMonitorProfileId: 'mp0000000001',
    });

    expect(executeQuery).toHaveBeenCalledTimes(1);
    const [monitorSql, monitorParams] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(monitorSql).toContain(
      "cd.deduction_kind = 'GROUP_CLASS_DISSOLVE'"
    );
    expect(monitorSql).toContain('cd.class_id IS NOT NULL');
    expect(monitorSql).toContain('FROM dream.classes c');
    expect(monitorSql).toContain('c.monitor_profile_id = $2');
    expect(monitorSql).toContain(' OR ');
    expect(monitorParams).toEqual(['accMonitor01', 'mp0000000001', 51]);
  });

  it('CreditDeductionMapper.listParentMovementsKeyset selects total_points/finance_remark and omits student_profiles JOIN', async () => {
    const executeQuery = jest.fn().mockResolvedValue([
      {
        movement_id: 'ded000000001',
        student_profile_id: 'stu000000001',
        total_lessons: 2,
        total_points: 205,
        finance_remark: 'Refund settled offline',
        reason_code: 'ONE_ON_ONE_MANUAL',
        order_id: 'ord000000001',
        created_at: '2026-12-01T00:00:00Z',
      },
    ]);
    const db = { executeQuery } as unknown as DatabaseService;
    const mapper = new CreditDeductionMapper(db);

    const page = await mapper.listParentMovementsKeyset({
      studentProfileIds: ['stu000000001'],
      limit: 20,
    });

    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('cd.total_points');
    expect(sql).toContain('cd.finance_remark');
    expect(sql).not.toContain('LEFT JOIN dream.student_profiles');
    expect(sql).not.toContain('student_nickname');
    expect(page.items[0]).toMatchObject({
      movementId: 'ded000000001',
      studentNickname: '',
      deltaCount: -2,
      totalPoints: 205,
      financeRemark: 'Refund settled offline',
    });
  });

  it('CreditDeductionMapper.findDetailById and listByDeductionIdDetailed resolve operator/holder names', async () => {
    const executeQuerySingle = jest.fn().mockResolvedValue({
      id: 'ded000000001',
      deduction_kind: 'ONE_ON_ONE_MANUAL',
      student_profile_id: 'stu000000001',
      class_id: null,
      source_tag: null,
      total_lessons: 2,
      total_points: 200,
      finance_remark: 'Parent requested refund',
      detail_json: [],
      operator_account_id: 'accAdmin0001',
      is_admin_fallback: false,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      operator_name: 'Admin One',
    });
    const executeQuery = jest.fn().mockResolvedValue([
      {
        id: 's1',
        deduction_id: 'ded000000001',
        order_id: 'ord000000001',
        holder_account_id: 'accMonitor02',
        lesson_count: 2,
        points: 200,
        holder_display_name: 'Leo Two',
      },
    ]);
    const db = {
      getOne: executeQuerySingle,
      executeQuery,
    } as unknown as DatabaseService;
    const mapper = new CreditDeductionMapper(db);

    const detail = await mapper.findDetailById('ded000000001');
    expect(detail?.operatorName).toBe('Admin One');
    expect(detail?.deduction.id).toBe('ded000000001');

    const slices = await mapper.listByDeductionIdDetailed('ded000000001');
    expect(slices[0]).toMatchObject({
      holderAccountId: 'accMonitor02',
      holderDisplayName: 'Leo Two',
      lessonCount: 2,
    });

    const [detailSql] = executeQuerySingle.mock.calls[0] as [string, unknown[]];
    expect(detailSql).toContain(
      'COALESCE(mp.display_name, aa.display_name, cd.operator_account_id) AS operator_name'
    );
    const [sliceSql] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sliceSql).toContain(
      'COALESCE(mp.display_name, aa.display_name, cdo.holder_account_id) AS holder_display_name'
    );
  });

  it('CourseOrderMapper.listByFilter adds the has_deduction EXISTS subquery and maps booleans', async () => {
    const makeOrderRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'ord000000001',
      order_kind: 'ONE_ON_ONE',
      source: 'MANUAL',
      status: 'PAID',
      student_profile_id: 'stu000000001',
      parent_account_id: 'accParent001',
      class_id: null,
      holder_account_id: 'accMonitor01',
      intended_teacher_profile_id: null,
      has_extra_prep_fee: false,
      total_lessons: 8,
      expected_points: 800,
      received_points: 800,
      force_submit_reason: null,
      cancel_reason: null,
      negotiation_status: null,
      negotiation_tags: null,
      negotiation_note: null,
      has_proof: false,
      has_deduction: false,
      renewal_cycle_start: null,
      renewal_target_key: null,
      overdue_cancel_at: null,
      hold_skip_reason: null,
      hold_skipped_weeks: null,
      linked_dissolved_class_id: null,
      business_remark: null,
      edit_version: 0,
      created_by: 'accMonitor01',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      ...overrides,
    });
    const executeQuery = jest.fn().mockResolvedValue([
      makeOrderRow({ id: 'ord1', has_deduction: true }),
      makeOrderRow({ id: 'ord2', has_deduction: false }),
      makeOrderRow({ id: 'ord3', has_deduction: null }),
    ]);
    const db = { executeQuery } as unknown as DatabaseService;
    const mapper = new CourseOrderMapper(db);

    const records = await mapper.listByFilter({ status: 'PAID' });

    expect(records.map((record) => record.hasDeduction)).toEqual([true, false, false]);
    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('FROM dream.course_orders o');
    expect(sql).toContain('AS has_deduction');
    expect(sql).toContain('cdo.order_id = o.id');
    expect(sql).toContain('o.status = $1');
    expect(sql).toContain('ORDER BY o.created_at DESC, o.id DESC');
  });

  it('CreditDeductionOrderSliceMapper.listDetailedByOrderId joins parent deduction and resolves operatorName', async () => {
    const executeQuery = jest.fn().mockResolvedValue([
      {
        id: 's1',
        deduction_id: 'ded000000001',
        order_id: 'ord000000001',
        holder_account_id: 'accMonitor02',
        lesson_count: 2,
        points: 200,
        deduction_created_at: '2026-12-02T00:00:00Z',
        operator_name: 'Admin One',
        finance_remark: 'Refund settled offline',
      },
    ]);
    const db = { executeQuery } as unknown as DatabaseService;
    const mapper = new CreditDeductionOrderSliceMapper(db);

    const slices = await mapper.listDetailedByOrderId('ord000000001');

    expect(slices[0]).toMatchObject({
      deductionId: 'ded000000001',
      operatorName: 'Admin One',
      financeRemark: 'Refund settled offline',
    });
    expect(slices[0].createdAt.toISOString()).toBe('2026-12-02T00:00:00.000Z');
    const [sql] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('JOIN dream.credit_deductions cd');
    expect(sql).toContain('LEFT JOIN dream.monitor_profiles mp');
    expect(sql).toContain('LEFT JOIN dream.admin_accounts aa');
    expect(sql).toContain('ORDER BY cd.created_at DESC, cdo.id ASC');
  });

  function createDetailHarness(
    overrides: {
      deduction?: Partial<CreditDeductionRecord>;
      slices?: Array<{
        id: string;
        deductionId: string;
        orderId: string;
        holderAccountId: string;
        lessonCount: number;
        points: number;
        holderDisplayName: string;
      }>;
      operatorName?: string;
      student?: Partial<StudentProfileRecord> | null;
      groupClass?: { id: string; name: string; monitorProfileId: string } | null;
      monitorProfile?: { id: string } | null;
    } = {}
  ) {
    const deduction = makeDeduction(overrides.deduction);
    const slices = overrides.slices ?? [
      {
        id: 's1',
        deductionId: deduction.id,
        orderId: 'ord000000001',
        holderAccountId: 'accMonitor02',
        lessonCount: 1,
        points: 100,
        holderDisplayName: 'Leo Two',
      },
    ];
    const proofs = [
      {
        id: 'pf1',
        deductionId: deduction.id,
        objectKey: 'private/dream/refunds/proofs/p1.webp',
        createdAt: new Date('2026-12-01T00:00:00Z'),
      },
    ];
    const creditDeductionMapper = {
      findDetailById: jest.fn().mockResolvedValue({
        deduction,
        operatorName: overrides.operatorName ?? 'Admin One',
      }),
      listByDeductionIdDetailed: jest.fn().mockResolvedValue(slices),
    } as unknown as CreditDeductionMapper;
    const proofMapper = {
      listByDeductionId: jest.fn().mockResolvedValue(proofs),
    } as unknown as CreditDeductionProofMapper;
    const student =
      overrides.student === undefined
        ? makeStudent({ accountId: 'accParent001', nickname: 'AliceZ' })
        : overrides.student;
    const studentProfileMapper = {
      findById: jest.fn().mockResolvedValue(student),
    } as unknown as StudentProfileMapper;
    const classMapper = {
      findById: jest.fn().mockResolvedValue(overrides.groupClass ?? null),
    } as unknown as ClassMapper;
    const monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(overrides.monitorProfile ?? null),
    } as unknown as MonitorProfileMapper;

    const service = new CreditDeductionService({
      creditDeductionMapper,
      proofMapper,
      studentProfileMapper,
      classMapper,
      monitorProfileMapper,
    });

    return {
      service,
      creditDeductionMapper,
      proofMapper,
      studentProfileMapper,
      classMapper,
      monitorProfileMapper,
    };
  }

  it('getDeductionDetail allows admins and returns operator/student/class names with slices and proofs', async () => {
    const harness = createDetailHarness({
      deduction: { classId: 'cls000000001' },
      groupClass: { id: 'cls000000001', name: 'Group A', monitorProfileId: 'mp0000000001' },
    });

    const result = await harness.service.getDeductionDetail(adminActor, 'ded000000001');

    expect(result).toMatchObject({
      operatorName: 'Admin One',
      studentNickname: 'AliceZ',
      className: 'Group A',
    });
    expect(result.deduction.id).toBe('ded000000001');
    expect(result.slices).toHaveLength(1);
    expect(result.proofs).toHaveLength(1);
    expect(result.proofs[0].objectKey).toBe('private/dream/refunds/proofs/p1.webp');
  });

  it('getDeductionDetail allows the operator monitor', async () => {
    const harness = createDetailHarness({
      deduction: { operatorAccountId: 'accMonitor01' },
    });

    const result = await harness.service.getDeductionDetail(monitorActor, 'ded000000001');
    expect(result.deduction.id).toBe('ded000000001');
  });

  it('getDeductionDetail allows a slice-holder monitor', async () => {
    const harness = createDetailHarness({
      deduction: { operatorAccountId: 'accAdmin0001' },
      slices: [
        {
          id: 's1',
          deductionId: 'ded000000001',
          orderId: 'ord000000001',
          holderAccountId: 'accMonitor01',
          lessonCount: 2,
          points: 200,
          holderDisplayName: 'Leo',
        },
      ],
    });

    const result = await harness.service.getDeductionDetail(monitorActor, 'ded000000001');
    expect(result.slices[0].holderDisplayName).toBe('Leo');
  });

  it('getDeductionDetail allows the current class-owner monitor for a group dissolve', async () => {
    const harness = createDetailHarness({
      deduction: {
        deductionKind: 'GROUP_CLASS_DISSOLVE',
        studentProfileId: null,
        classId: 'cls000000001',
        operatorAccountId: 'accAdmin0001',
      },
      slices: [
        {
          id: 's1',
          deductionId: 'ded000000001',
          orderId: 'ord000000001',
          holderAccountId: 'accMonitor02',
          lessonCount: 2,
          points: 200,
          holderDisplayName: 'Leo Two',
        },
      ],
      groupClass: { id: 'cls000000001', name: 'Group A', monitorProfileId: 'mp0000000001' },
      monitorProfile: { id: 'mp0000000001' },
    });

    const result = await harness.service.getDeductionDetail(monitorActor, 'ded000000001');
    expect(result.className).toBe('Group A');
    expect(result.studentNickname).toBe('');
  });

  it('getDeductionDetail allows the owning parent for a 1v1 deduction', async () => {
    const harness = createDetailHarness({
      deduction: { deductionKind: 'ONE_ON_ONE_MANUAL', studentProfileId: 'stu000000001' },
      student: makeStudent({ accountId: 'accParent001', nickname: 'AliceZ' }),
    });

    const result = await harness.service.getDeductionDetail(parentActor, 'ded000000001');
    expect(result.studentNickname).toBe('AliceZ');
  });

  it('getDeductionDetail masks group-dissolve and foreign-student deductions from parents with 404', async () => {
    const groupHarness = createDetailHarness({
      deduction: {
        deductionKind: 'GROUP_CLASS_DISSOLVE',
        studentProfileId: 'stu000000001',
        classId: 'cls000000001',
      },
      student: makeStudent({ accountId: 'accParent001' }),
    });
    await expect(
      groupHarness.service.getDeductionDetail(parentActor, 'ded000000001')
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'CREDIT_DEDUCTION_NOT_FOUND' });

    const foreignHarness = createDetailHarness({
      student: makeStudent({ accountId: 'accParentOther' }),
    });
    await expect(
      foreignHarness.service.getDeductionDetail(parentActor, 'ded000000001')
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'CREDIT_DEDUCTION_NOT_FOUND' });
  });

  it('getDeductionDetail masks an unrelated monitor with 404', async () => {
    const harness = createDetailHarness({
      deduction: { operatorAccountId: 'accAdmin0001' },
      monitorProfile: { id: 'mp0000000099' },
    });

    await expect(
      harness.service.getDeductionDetail(monitorActor, 'ded000000001')
    ).rejects.toMatchObject({ statusCode: 404, errorCode: 'CREDIT_DEDUCTION_NOT_FOUND' });
  });

  it('getDeductionDetail returns 404 when the deduction does not exist', async () => {
    const creditDeductionMapper = {
      findDetailById: jest.fn().mockResolvedValue(null),
    } as unknown as CreditDeductionMapper;
    const service = new CreditDeductionService({ creditDeductionMapper });

    await expect(service.getDeductionDetail(adminActor, 'ded000000404')).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'CREDIT_DEDUCTION_NOT_FOUND',
    });
  });
});
