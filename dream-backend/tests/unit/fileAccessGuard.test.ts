/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderProofRecord,
  CourseOrderRecord,
  IdentityContextService,
  MonitorProfileMapper,
  RoleResolutionSnapshot,
  StudentProfileMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  TransferOrderMapper,
  TransferOrderRecord,
} from '@topeetop/dream-core';
import { createDreamFileAccessGuard } from '../../src/adapters/fileAccessGuard.adapter.js';

function makeSnapshot(
  accountId: string,
  effectiveRoles: RoleResolutionSnapshot['effectiveRoles']
): RoleResolutionSnapshot {
  return {
    accountId,
    primaryRole: effectiveRoles[0] ?? 'parent',
    effectiveRoles,
    adminAccount: effectiveRoles.includes('admin')
      ? { id: 'adm_1', displayName: 'Admin', isPermanentPrimary: false }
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
      monitorProfileMapper: {} as unknown as MonitorProfileMapper,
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

  it('allows the intended teacher monitor', async () => {
    arrangeOrder();
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_intended', ['monitor'])
    );
    mockTeacherProfileMapper.findById.mockResolvedValueOnce({
      monitorProfileId: 'mon_1',
    } as never);

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_intended',
        resourceType: 'course_order',
        resourceId: 'ord_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
    expect(mockTimeslotMapper.hasActiveTeacherUnderMonitor).not.toHaveBeenCalled();
  });

  it('allows a monitor with an active timeslot teacher', async () => {
    arrangeOrder(
      makeCourseOrder({ intendedTeacherProfileId: null })
    );
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_active', ['monitor'])
    );
    mockTimeslotMapper.hasActiveTeacherUnderMonitor.mockResolvedValueOnce(true);

    await expect(
      buildGuard().assertCanRead({
        actorAccountId: 'acc_mon_active',
        resourceType: 'course_order',
        resourceId: 'ord_00000001',
        key: validKey,
      })
    ).resolves.toBeUndefined();
    expect(mockTimeslotMapper.hasActiveTeacherUnderMonitor).toHaveBeenCalledWith(
      'stu_00000001',
      'mon_1'
    );
  });

  it('blocks an unrelated monitor', async () => {
    arrangeOrder();
    mockIdentityService.resolveRolesFromCache.mockResolvedValueOnce(
      makeSnapshot('acc_mon_unrelated', ['monitor'])
    );
    mockTeacherProfileMapper.findById.mockResolvedValueOnce({
      monitorProfileId: 'mon_other',
    } as never);
    mockTimeslotMapper.hasActiveTeacherUnderMonitor.mockResolvedValueOnce(false);

    await expectForbidden(buildGuard(), 'acc_mon_unrelated');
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
