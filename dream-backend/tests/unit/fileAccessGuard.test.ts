/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  ClassMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderProofRecord,
  CourseOrderRecord,
  CreditDeductionMapper,
  CreditDeductionOrderSliceMapper,
  CreditDeductionOrderSliceRecord,
  CreditDeductionProofMapper,
  CreditDeductionProofRecord,
  CreditDeductionRecord,
  IdentityContextService,
  MonitorProfileMapper,
  RoleResolutionSnapshot,
  StudentProfileMapper,
  TeacherProfileMapper,
  TeacherSalaryReportMapper,
  TeacherSalaryReportRecord,
  TimeslotMapper,
  TransferOrderMapper,
  TransferOrderRecord,
  FileAccessGuardPort,
} from '@topeetop/dream-core';
import { createDreamFileAccessGuard } from '../../src/adapters/fileAccessGuard.adapter.js';

function makeSnapshot(
  accountId: string,
  effectiveRoles: RoleResolutionSnapshot['effectiveRoles'],
  isPermanentPrimary = false
): RoleResolutionSnapshot {
  return {
    accountId,
    primaryRole: effectiveRoles[0] ?? 'parent',
    effectiveRoles,
    adminAccount: effectiveRoles.includes('admin')
      ? { id: 'adm_1', displayName: 'Admin', isPermanentPrimary }
      : null,
    monitorProfile: effectiveRoles.includes('monitor')
      ? { id: 'mon_1', displayName: 'Monitor', status: 'ACTIVE' }
      : null,
    teacherProfile: effectiveRoles.includes('teacher')
      ? { id: 'tch_1', displayName: 'Teacher', status: 'ACTIVE' }
      : null,
  };
}

function makeTransferOrder(overrides: Partial<TransferOrderRecord> = {}): TransferOrderRecord {
  const now = new Date('2026-12-10T10:00:00.000Z');
  return {
    id: 'tr_00000001',
    orderNo: 'TR-202612-0001',
    orderType: 'WEEKLY',
    holderAccountId: 'acc_mon_holder',
    weekStartDate: '2026-12-07',
    weekEndDate: '2026-12-13',
    status: 'PENDING_CONFIRM',
    totalPoints: 200,
    prePooledPoints: 50,
    cashDuePoints: 150,
    totalSlotCount: 4,
    proofFileKeys: ['private/dream/transfers/proofs/202612/10/proof1.webp'],
    proxySubmittedBy: null,
    proxyNote: null,
    rejectReason: null,
    voidReason: null,
    approvedBy: null,
    approvedAt: null,
    dueAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('createDreamFileAccessGuard - transfer_order (transfer_proof)', () => {
  const validKey = 'private/dream/transfers/proofs/202612/10/proof1.webp';

  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockTransferOrderMapper: jest.Mocked<TransferOrderMapper>;

  beforeEach(() => {
    mockIdentityService = {
      resolveRolesFromCache: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;
    mockTransferOrderMapper = {
      findById: jest.fn(),
    } as unknown as jest.Mocked<TransferOrderMapper>;
  });

  function buildGuard() {
    return createDreamFileAccessGuard({
      identityService: mockIdentityService,
      studentProfileMapper: {} as unknown as StudentProfileMapper,
      monitorProfileMapper: {} as unknown as MonitorProfileMapper,
      teacherProfileMapper: {} as unknown as TeacherProfileMapper,
      courseOrderMapper: {} as unknown as CourseOrderMapper,
      courseOrderProofMapper: {} as unknown as CourseOrderProofMapper,
      timeslotMapper: {} as unknown as TimeslotMapper,
      transferOrderMapper: mockTransferOrderMapper,
    });
  }

  it('allows admin when key is in order.proofFileKeys', async () => {
    mockTransferOrderMapper.findById.mockResolvedValueOnce(makeTransferOrder());
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_admin_1', ['admin'])
    );

    const guard = buildGuard();
    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_admin_1',
        resourceType: 'transfer_order',
        resourceId: 'tr_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('allows holder monitor when order.holderAccountId matches actorAccountId and key is in order.proofFileKeys', async () => {
    mockTransferOrderMapper.findById.mockResolvedValueOnce(makeTransferOrder());
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_holder', ['monitor'])
    );

    const guard = buildGuard();
    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_mon_holder',
        resourceType: 'transfer_order',
        resourceId: 'tr_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('blocks non-holder monitor with 403 FORBIDDEN_FILE_ACCESS', async () => {
    mockTransferOrderMapper.findById.mockResolvedValueOnce(makeTransferOrder());
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_other', ['monitor'])
    );

    const guard = buildGuard();
    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_mon_other',
        resourceType: 'transfer_order',
        resourceId: 'tr_00000001',
        key: validKey,
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });
  });

  it('blocks parent and teacher with 403 FORBIDDEN_FILE_ACCESS', async () => {
    const guard = buildGuard();

    mockTransferOrderMapper.findById.mockResolvedValueOnce(makeTransferOrder());
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_parent_1', ['parent'])
    );
    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_parent_1',
        resourceType: 'transfer_order',
        resourceId: 'tr_00000001',
        key: validKey,
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });

    mockTransferOrderMapper.findById.mockResolvedValueOnce(makeTransferOrder());
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_teacher_1', ['teacher'])
    );
    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_teacher_1',
        resourceType: 'transfer_order',
        resourceId: 'tr_00000001',
        key: validKey,
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });
  });

  it('blocks admin and holder monitor when key is not in order.proofFileKeys or order is missing', async () => {
    const guard = buildGuard();

    mockTransferOrderMapper.findById.mockResolvedValueOnce(makeTransferOrder());
    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_admin_1',
        resourceType: 'transfer_order',
        resourceId: 'tr_00000001',
        key: 'private/dream/transfers/proofs/202612/10/other.webp',
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });

    mockTransferOrderMapper.findById.mockResolvedValueOnce(null);
    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_mon_holder',
        resourceType: 'transfer_order',
        resourceId: 'tr_missing',
        key: validKey,
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });

    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_admin_1',
        resourceType: 'transfer_order',
        resourceId: 'tr_00000001',
        key: 'private/dream/orders/proofs/202612/10/wrong-prefix.webp',
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });
  });
});

function makeCourseOrder(overrides: Partial<CourseOrderRecord> = {}): CourseOrderRecord {
  const now = new Date('2026-12-10T10:00:00.000Z');
  return {
    id: 'ord_00000001',
    orderKind: 'ONE_ON_ONE',
    source: 'MANUAL',
    status: 'PENDING_CONFIRM',
    studentProfileId: 'stu_00000001',
    parentAccountId: 'acc_parent_owner',
    classId: null,
    holderAccountId: 'acc_mon_holder',
    intendedTeacherProfileId: 'tch_intended',
    hasExtraPrepFee: false,
    totalLessons: 4,
    expectedPoints: 400,
    receivedPoints: 400,
    forceSubmitReason: null,
    cancelReason: null,
    negotiationStatus: null,
    negotiationTags: null,
    negotiationNote: null,
    hasProof: true,
    preScheduleKind: null,
    idempotencyKey: null,
    renewalCycleStart: null,
    renewalTargetKey: null,
    overdueCancelAt: null,
    holdSkipReason: null,
    holdSkippedWeeks: null,
    linkedDissolvedClassId: null,
    businessRemark: null,
    editVersion: 1,
    createdBy: 'acc_mon_holder',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCourseOrderProof(objectKey: string): CourseOrderProofRecord {
  return {
    id: 'prf_00000001',
    orderId: 'ord_00000001',
    objectKey,
    uploadedBy: 'acc_mon_holder',
    uploaderRole: 'MONITOR',
    createdAt: new Date('2026-12-10T10:00:00.000Z'),
  };
}

describe('createDreamFileAccessGuard - course_order (order proofs)', () => {
  const validKey = 'private/dream/orders/proofs/202612/10/proof.webp';

  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockCourseOrderMapper: jest.Mocked<CourseOrderMapper>;
  let mockCourseOrderProofMapper: jest.Mocked<CourseOrderProofMapper>;
  let mockMonitorProfileMapper: jest.Mocked<Pick<MonitorProfileMapper, 'findById'>>;
  let mockTeacherProfileMapper: jest.Mocked<TeacherProfileMapper>;
  let mockTimeslotMapper: jest.Mocked<TimeslotMapper>;

  beforeEach(() => {
    mockIdentityService = {
      resolveRolesFromCache: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;
    mockCourseOrderMapper = {
      findById: jest.fn(),
    } as unknown as jest.Mocked<CourseOrderMapper>;
    mockCourseOrderProofMapper = {
      listByOrderId: jest.fn(),
    } as unknown as jest.Mocked<CourseOrderProofMapper>;
    mockMonitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'mon_1',
        accountId: 'acc_mon_active',
        status: 'ACTIVE',
        displayName: 'Monitor',
      } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>),
    };
    mockTeacherProfileMapper = {
      findById: jest.fn(),
    } as unknown as jest.Mocked<TeacherProfileMapper>;
    mockTimeslotMapper = {
      hasActiveTeacherUnderMonitor: jest.fn(),
    } as unknown as jest.Mocked<TimeslotMapper>;
  });

  function buildGuard() {
    return createDreamFileAccessGuard({
      identityService: mockIdentityService,
      studentProfileMapper: {} as unknown as StudentProfileMapper,
      monitorProfileMapper: mockMonitorProfileMapper as unknown as MonitorProfileMapper,
      teacherProfileMapper: mockTeacherProfileMapper,
      courseOrderMapper: mockCourseOrderMapper,
      courseOrderProofMapper: mockCourseOrderProofMapper,
      timeslotMapper: mockTimeslotMapper,
      transferOrderMapper: {} as unknown as TransferOrderMapper,
    });
  }

  function arrangeOrder(order: CourseOrderRecord = makeCourseOrder()): void {
    mockCourseOrderMapper.findById.mockResolvedValueOnce(order);
    mockCourseOrderProofMapper.listByOrderId.mockResolvedValueOnce([
      makeCourseOrderProof(validKey),
    ]);
  }

  async function expectForbidden(
    guard: ReturnType<typeof createDreamFileAccessGuard>,
    actorAccountId: string,
    key = validKey,
    resourceId = 'ord_00000001'
  ): Promise<void> {
    await expect(
      guard.assertCanRead({
        actorAccountId,
        resourceType: 'course_order',
        resourceId,
        key,
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });
  }

  it('allows admin', async () => {
    arrangeOrder();
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_admin_1', ['admin'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_admin_1',
        resourceType: 'course_order',
        resourceId: 'ord_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('allows the order parent', async () => {
    arrangeOrder();
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_parent_owner', ['parent'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_parent_owner',
        resourceType: 'course_order',
        resourceId: 'ord_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('blocks a different parent', async () => {
    arrangeOrder();
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_parent_other', ['parent'])
    );

    await expectForbidden(buildGuard(), 'acc_parent_other');
  });

  it('allows the funds-holder monitor', async () => {
    arrangeOrder();
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_holder', ['monitor'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_holder',
        resourceType: 'course_order',
        resourceId: 'ord_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('allows an unrelated active monitor', async () => {
    arrangeOrder(
      makeCourseOrder({
        holderAccountId: 'acc_other_holder',
        intendedTeacherProfileId: null,
      })
    );
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_unrelated', ['monitor'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_unrelated',
        resourceType: 'course_order',
        resourceId: 'ord_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
    expect(mockMonitorProfileMapper.findById).toHaveBeenCalledWith('mon_1');
  });

  it('blocks a RESIGNED monitor', async () => {
    arrangeOrder();
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_resigned', ['monitor'])
    );
    mockMonitorProfileMapper.findById.mockResolvedValueOnce({
      id: 'mon_1',
      accountId: 'acc_mon_resigned',
      status: 'RESIGNED',
      displayName: 'Monitor',
    } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>);

    await expectForbidden(buildGuard(), 'acc_mon_resigned');
  });

  it('blocks a teacher', async () => {
    arrangeOrder();
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_teacher_1', ['teacher'])
    );

    await expectForbidden(buildGuard(), 'acc_teacher_1');
  });

  it('blocks a key that does not belong to the order', async () => {
    arrangeOrder();

    await expectForbidden(
      buildGuard(),
      'acc_admin_1',
      'private/dream/orders/proofs/202612/10/other.webp'
    );
  });
});

function makeDeduction(
  overrides: Partial<CreditDeductionRecord> = {}
): CreditDeductionRecord {
  const now = new Date('2026-12-10T10:00:00.000Z');
  return {
    id: 'ded_00000001',
    deductionKind: 'ONE_ON_ONE_MANUAL',
    studentProfileId: 'stu_00000001',
    classId: null,
    sourceTag: null,
    totalLessons: 2,
    totalPoints: 200,
    financeRemark: 'Offline WeChat refund',
    detailJson: [],
    operatorAccountId: 'acc_mon_operator',
    isAdminFallback: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeDeductionSlice(
  overrides: Partial<CreditDeductionOrderSliceRecord> = {}
): CreditDeductionOrderSliceRecord {
  return {
    id: 's_000000001',
    deductionId: 'ded_00000001',
    orderId: 'ord_00000001',
    holderAccountId: 'acc_mon_holder',
    lessonCount: 2,
    points: 200,
    ...overrides,
  };
}

function makeDeductionProof(objectKey: string): CreditDeductionProofRecord {
  return {
    id: 'pf_00000001',
    deductionId: 'ded_00000001',
    objectKey,
    createdAt: new Date('2026-12-10T10:00:00.000Z'),
  };
}

describe('createDreamFileAccessGuard - credit_deduction (refund proofs)', () => {
  const validKey = 'private/dream/refunds/proofs/202612/10/proof.webp';

  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockStudentProfileMapper: jest.Mocked<Pick<StudentProfileMapper, 'findById'>>;
  let mockMonitorProfileMapper: jest.Mocked<Pick<MonitorProfileMapper, 'findById'>>;
  let mockCreditDeductionMapper: jest.Mocked<Pick<CreditDeductionMapper, 'findById'>>;
  let mockSliceMapper: jest.Mocked<
    Pick<CreditDeductionOrderSliceMapper, 'listByDeductionId'>
  >;
  let mockProofMapper: jest.Mocked<
    Pick<CreditDeductionProofMapper, 'listByDeductionId'>
  >;
  let mockClassMapper: jest.Mocked<Pick<ClassMapper, 'findById'>>;

  beforeEach(() => {
    mockIdentityService = {
      resolveRolesFromCache: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;
    mockStudentProfileMapper = {
      findById: jest.fn().mockResolvedValue({ accountId: 'acc_parent_owner' } as never),
    };
    mockMonitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'mon_1',
        accountId: 'acc_mon_active',
        status: 'ACTIVE',
        displayName: 'Monitor',
      } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>),
    };
    mockCreditDeductionMapper = {
      findById: jest.fn().mockResolvedValue(makeDeduction()),
    };
    mockSliceMapper = {
      listByDeductionId: jest.fn().mockResolvedValue([makeDeductionSlice()]),
    };
    mockProofMapper = {
      listByDeductionId: jest.fn().mockResolvedValue([makeDeductionProof(validKey)]),
    };
    mockClassMapper = {
      findById: jest.fn().mockResolvedValue(null),
    };
  });

  function buildGuard() {
    return createDreamFileAccessGuard({
      identityService: mockIdentityService,
      studentProfileMapper: mockStudentProfileMapper as unknown as StudentProfileMapper,
      monitorProfileMapper: mockMonitorProfileMapper as unknown as MonitorProfileMapper,
      teacherProfileMapper: {} as unknown as TeacherProfileMapper,
      courseOrderMapper: {} as unknown as CourseOrderMapper,
      courseOrderProofMapper: {} as unknown as CourseOrderProofMapper,
      timeslotMapper: {} as unknown as TimeslotMapper,
      transferOrderMapper: {} as unknown as TransferOrderMapper,
      creditDeductionMapper: mockCreditDeductionMapper as unknown as CreditDeductionMapper,
      creditDeductionSliceMapper:
        mockSliceMapper as unknown as CreditDeductionOrderSliceMapper,
      creditDeductionProofMapper:
        mockProofMapper as unknown as CreditDeductionProofMapper,
      classMapper: mockClassMapper as unknown as ClassMapper,
    });
  }

  async function expectCreditForbidden(
    actorAccountId: string,
    key = validKey,
    resourceId = 'ded_00000001'
  ): Promise<void> {
    await expect(
      buildGuard().assertCanRead({
        actorAccountId,
        resourceType: 'credit_deduction',
        resourceId,
        key,
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });
  }

  it('allows an admin when the key belongs to the deduction', async () => {
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_admin_1', ['admin'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_admin_1',
        resourceType: 'credit_deduction',
        resourceId: 'ded_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('allows the owning parent for a 1v1 deduction', async () => {
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_parent_owner', ['parent'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_parent_owner',
        resourceType: 'credit_deduction',
        resourceId: 'ded_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('blocks a different parent', async () => {
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_parent_other', ['parent'])
    );

    await expectCreditForbidden('acc_parent_other');
  });

  it('blocks a parent for a group-dissolve deduction', async () => {
    mockCreditDeductionMapper.findById.mockResolvedValueOnce(
      makeDeduction({
        deductionKind: 'GROUP_CLASS_DISSOLVE',
        studentProfileId: 'stu000000001',
        classId: 'cls000000001',
      })
    );
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_parent_owner', ['parent'])
    );

    await expectCreditForbidden('acc_parent_owner');
  });

  it('allows the deduction operator monitor', async () => {
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_operator', ['monitor'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_operator',
        resourceType: 'credit_deduction',
        resourceId: 'ded_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('allows a slice-holder monitor', async () => {
    mockCreditDeductionMapper.findById.mockResolvedValueOnce(
      makeDeduction({ operatorAccountId: 'acc_admin_1' })
    );
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_holder', ['monitor'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_holder',
        resourceType: 'credit_deduction',
        resourceId: 'ded_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
  });

  it('allows a monitor who currently owns the dissolved class even if resigned', async () => {
    mockCreditDeductionMapper.findById.mockResolvedValueOnce(
      makeDeduction({
        deductionKind: 'GROUP_CLASS_DISSOLVE',
        studentProfileId: null,
        classId: 'cls000000001',
        operatorAccountId: 'acc_admin_1',
      })
    );
    mockMonitorProfileMapper.findById.mockResolvedValueOnce({
      id: 'mon_1',
      accountId: 'acc_mon_class_owner',
      status: 'RESIGNED',
      displayName: 'Monitor',
    } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>);
    mockSliceMapper.listByDeductionId.mockResolvedValueOnce([
      makeDeductionSlice({ holderAccountId: 'acc_mon_other_holder' }),
    ]);
    mockClassMapper.findById.mockResolvedValueOnce({
      monitorProfileId: 'mon_1',
    } as never);
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_class_owner', ['monitor'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_class_owner',
        resourceType: 'credit_deduction',
        resourceId: 'ded_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
    expect(mockClassMapper.findById).toHaveBeenCalledWith('cls000000001');
  });

  it('allows an unrelated active monitor', async () => {
    mockCreditDeductionMapper.findById.mockResolvedValueOnce(
      makeDeduction({ operatorAccountId: 'acc_admin_1' })
    );
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_unrelated', ['monitor'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_unrelated',
        resourceType: 'credit_deduction',
        resourceId: 'ded_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
    expect(mockMonitorProfileMapper.findById).toHaveBeenCalledWith('mon_1');
  });

  it('blocks a RESIGNED unrelated monitor', async () => {
    mockCreditDeductionMapper.findById.mockResolvedValueOnce(
      makeDeduction({ operatorAccountId: 'acc_admin_1' })
    );
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_resigned', ['monitor'])
    );
    mockMonitorProfileMapper.findById.mockResolvedValueOnce({
      id: 'mon_1',
      accountId: 'acc_mon_resigned',
      status: 'RESIGNED',
      displayName: 'Monitor',
    } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>);

    await expectCreditForbidden('acc_mon_resigned');
  });

  it('blocks a teacher', async () => {
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_teacher_1', ['teacher'])
    );

    await expectCreditForbidden('acc_teacher_1');
  });

  it('blocks a key outside private/dream/refunds/proofs/', async () => {
    await expectCreditForbidden(
      'acc_admin_1',
      'private/dream/orders/proofs/202612/10/wrong-prefix.webp'
    );
  });

  it('blocks a key that does not belong to the deduction', async () => {
    mockProofMapper.listByDeductionId.mockResolvedValueOnce([
      makeDeductionProof('private/dream/refunds/proofs/202612/10/other.webp'),
    ]);
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_admin_1', ['admin'])
    );

    await expectCreditForbidden('acc_admin_1');
  });

  it('blocks a missing deduction', async () => {
    mockCreditDeductionMapper.findById.mockResolvedValueOnce(null);

    await expectCreditForbidden('acc_admin_1', validKey, 'ded_missing_1');
  });
});

function makeSalaryReport(
  overrides: Partial<TeacherSalaryReportRecord> = {}
): TeacherSalaryReportRecord {
  const now = new Date('2026-12-10T10:00:00.000Z');
  return {
    id: 'sr_000000001',
    reportNo: 'tch_00000001-2026-W48',
    teacherId: 'tch_00000001',
    isoWeekCode: '2026-W48',
    weekStartDate: '2026-11-23',
    weekEndDate: '2026-11-29',
    status: 'PAID',
    oneOnOneRegularCount: 1,
    subCoverCount: 0,
    sub1v1Count: 0,
    subGroupCount: 0,
    groupRegularCount: 0,
    extraPrepFeeCount: 0,
    actualAttendanceTotalCount: 1,
    adjustmentNetCount: 0,
    payoutSettlementTotalCount: 1,
    hasIrregularWarning: false,
    manual1v1RatePoints: null,
    manualGroupRatePoints: null,
    trialTotalPoints: null,
    proofFileKey: 'private/dream/salaries/proofs/202612/10/proof.webp',
    payoutNote: null,
    warningMessage: null,
    paidBy: 'acc_perm_1',
    paidAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('createDreamFileAccessGuard - salary_report (salary payout proof)', () => {
  const validKey = 'private/dream/salaries/proofs/202612/10/proof.webp';

  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockSalaryReportMapper: jest.Mocked<Pick<TeacherSalaryReportMapper, 'findById'>>;
  let fallbackGuard: jest.Mocked<FileAccessGuardPort>;

  beforeEach(() => {
    mockIdentityService = {
      resolveRolesFromCache: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;
    mockSalaryReportMapper = {
      findById: jest.fn().mockResolvedValue(makeSalaryReport()),
    };
    fallbackGuard = {
      assertCanRead: jest.fn().mockResolvedValue(undefined),
    };
  });

  function buildGuard() {
    return createDreamFileAccessGuard({
      identityService: mockIdentityService,
      teacherSalaryReportMapper:
        mockSalaryReportMapper as unknown as TeacherSalaryReportMapper,
      fallbackGuard: fallbackGuard as unknown as FileAccessGuardPort,
    });
  }

  async function expectForbidden(
    actorAccountId: string,
    key = validKey,
    resourceId = 'sr_000000001'
  ): Promise<void> {
    await expect(
      buildGuard().assertCanRead({
        actorAccountId,
        resourceType: 'salary_report',
        resourceId,
        key,
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });
  }

  it('allows the permanent primary admin when the key equals the report proofFileKey', async () => {
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_perm_1', ['admin'], true)
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_perm_1',
        resourceType: 'salary_report',
        resourceId: 'sr_000000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
    expect(mockSalaryReportMapper.findById).toHaveBeenCalledWith('sr_000000001');
    expect(fallbackGuard.assertCanRead).not.toHaveBeenCalled();
  });

  it('blocks a regular admin, teacher, and monitor with 403 FORBIDDEN_FILE_ACCESS', async () => {
    mockIdentityService.resolveRolesFromCache.mockResolvedValue(
      makeSnapshot('acc_regular_admin', ['admin'], false)
    );
    await expectForbidden('acc_regular_admin');

    mockIdentityService.resolveRolesFromCache.mockResolvedValue(
      makeSnapshot('acc_teacher_1', ['teacher'])
    );
    await expectForbidden('acc_teacher_1');

    mockIdentityService.resolveRolesFromCache.mockResolvedValue(
      makeSnapshot('acc_mon_1', ['monitor'])
    );
    await expectForbidden('acc_mon_1');

    expect(fallbackGuard.assertCanRead).not.toHaveBeenCalled();
  });

  it('blocks a permanent admin when the key does not match the report proofFileKey', async () => {
    mockSalaryReportMapper.findById.mockResolvedValueOnce(
      makeSalaryReport({ proofFileKey: 'private/dream/salaries/proofs/202612/10/other.webp' })
    );

    await expectForbidden('acc_perm_1');

    mockSalaryReportMapper.findById.mockResolvedValueOnce(makeSalaryReport({ proofFileKey: null }));
    await expectForbidden('acc_perm_1');
  });

  it('blocks a key outside private/dream/salaries/proofs/ without consulting the report', async () => {
    await expectForbidden(
      'acc_perm_1',
      'private/dream/orders/proofs/202612/10/wrong-prefix.webp'
    );

    expect(mockSalaryReportMapper.findById).not.toHaveBeenCalled();
  });

  it('blocks a missing report and never falls back to the any-authenticated guard', async () => {
    mockSalaryReportMapper.findById.mockResolvedValueOnce(null);

    await expectForbidden('acc_perm_1', validKey, 'sr_missing_1');

    expect(fallbackGuard.assertCanRead).not.toHaveBeenCalled();
  });
});

describe('createDreamFileAccessGuard - student_classin_qr (active monitor widening)', () => {
  const qrKey = 'private/dream/students/qr/202612/10/stu_qr.webp';

  let mockIdentityService: jest.Mocked<IdentityContextService>;
  let mockStudentProfileMapper: jest.Mocked<Pick<StudentProfileMapper, 'findById'>>;
  let mockMonitorProfileMapper: jest.Mocked<Pick<MonitorProfileMapper, 'findById'>>;

  beforeEach(() => {
    mockIdentityService = {
      resolveRolesFromCache: jest.fn(),
    } as unknown as jest.Mocked<IdentityContextService>;
    mockStudentProfileMapper = {
      findById: jest.fn(),
    };
    mockMonitorProfileMapper = {
      findById: jest.fn().mockResolvedValue({
        id: 'mon_1',
        accountId: 'acc_mon_unrelated',
        status: 'ACTIVE',
        displayName: 'Monitor',
      } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>),
    };
  });

  function buildGuard() {
    return createDreamFileAccessGuard({
      identityService: mockIdentityService,
      studentProfileMapper: mockStudentProfileMapper as unknown as StudentProfileMapper,
      monitorProfileMapper: mockMonitorProfileMapper as unknown as MonitorProfileMapper,
    });
  }

  it('allows an unrelated active monitor to read UNBOUND student QR', async () => {
    mockStudentProfileMapper.findById.mockResolvedValueOnce({
      id: 'stu_unbound_1',
      accountId: null,
      status: 'UNBOUND',
      trialOwnerMonitorId: 'mon_other',
      classinQrKey: qrKey,
    } as never);
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_unrelated', ['monitor'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_unrelated',
        resourceType: 'student_classin_qr',
        resourceId: 'stu_unbound_1',
        key: qrKey,
      })
    ).resolves.toBeUndefined();
  });

  it('allows an unrelated active monitor to read ACTIVE student QR', async () => {
    mockStudentProfileMapper.findById.mockResolvedValueOnce({
      id: 'stu_active_1',
      accountId: 'acc_parent_1',
      status: 'ACTIVE',
      trialOwnerMonitorId: null,
      classinQrKey: qrKey,
    } as never);
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_unrelated', ['monitor'])
    );

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_unrelated',
        resourceType: 'student_classin_qr',
        resourceId: 'stu_active_1',
        key: qrKey,
      })
    ).resolves.toBeUndefined();
  });

  it('blocks a RESIGNED monitor from reading student QR', async () => {
    mockStudentProfileMapper.findById.mockResolvedValueOnce({
      id: 'stu_unbound_1',
      accountId: null,
      status: 'UNBOUND',
      trialOwnerMonitorId: 'mon_1',
      classinQrKey: qrKey,
    } as never);
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_resigned', ['monitor'])
    );
    mockMonitorProfileMapper.findById.mockResolvedValueOnce({
      id: 'mon_1',
      accountId: 'acc_mon_resigned',
      status: 'RESIGNED',
      displayName: 'Monitor',
    } as NonNullable<Awaited<ReturnType<MonitorProfileMapper['findById']>>>);

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_resigned',
        resourceType: 'student_classin_qr',
        resourceId: 'stu_unbound_1',
        key: qrKey,
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
    });
  });
});

describe('createDreamFileAccessGuard - default fail-closed fallbackGuard', () => {
  it('rejects unknown resourceType with 403 FORBIDDEN_FILE_ACCESS by default', async () => {
    const guard = createDreamFileAccessGuard();
    await expect(
      guard.assertCanRead({
        actorAccountId: 'acc_any',
        resourceType: 'unregistered_resource' as never,
        resourceId: 'res_00000001',
        key: 'private/dream/unknown/file.webp',
      })
    ).rejects.toMatchObject<Partial<ApiError>>({
      statusCode: 403,
      errorCode: 'FORBIDDEN_FILE_ACCESS',
    });
  });

  it('invokes explicitly injected deps.fallbackGuard for unknown resourceType', async () => {
    const customFallback: jest.Mocked<FileAccessGuardPort> = {
      assertCanRead: jest.fn().mockResolvedValue(undefined),
    };
    const guard = createDreamFileAccessGuard({ fallbackGuard: customFallback });
    const input = {
      actorAccountId: 'acc_any',
      resourceType: 'unregistered_resource' as never,
      resourceId: 'res_00000001',
      key: 'private/dream/unknown/file.webp',
    };

    await expect(guard.assertCanRead(input)).resolves.toBeUndefined();
    expect(customFallback.assertCanRead).toHaveBeenCalledWith(input);
  });
});
