/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  CourseOrderMapper,
  IdentityContextService,
  MonitorProfileMapper,
  RoleResolutionSnapshot,
  StudentProfileMapper,
  TeacherProfileMapper,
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
