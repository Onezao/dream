/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  HomeBadgeService,
  HomeBadgesQuerySchema,
  type NotificationBadgePort,
  type NotificationBadgeSummary,
  type OpsBadgeProbePorts,
  type RoleResolutionSnapshot,
} from '../../src/index.js';

function createMockProbes(): Required<{
  dispatch: { hasPendingDispatchBadge: jest.Mock<Promise<boolean>, [string?]> };
  courseOrders: { hasPendingBadge: jest.Mock<Promise<boolean>, [string?]> };
  refundOrders: { hasPendingBadge: jest.Mock<Promise<boolean>, [string?]> };
  transfers: {
    hasPendingMonitorBadge: jest.Mock<Promise<boolean>, [string]>;
    hasPendingAdminAuditBadge: jest.Mock<Promise<boolean>, []>;
    hasAbnormalRollbackBadge: jest.Mock<Promise<boolean>, []>;
  };
  weeklySettlements: { hasPendingPayoutBadge: jest.Mock<Promise<boolean>, []> };
}> {
  return {
    dispatch: {
      hasPendingDispatchBadge: jest.fn(async () => true),
    },
    courseOrders: {
      hasPendingBadge: jest.fn(async () => true),
    },
    refundOrders: {
      hasPendingBadge: jest.fn(async () => true),
    },
    transfers: {
      hasPendingMonitorBadge: jest.fn<Promise<boolean>, [string]>(async () => true),
      hasPendingAdminAuditBadge: jest.fn<Promise<boolean>, []>(async () => true),
      hasAbnormalRollbackBadge: jest.fn<Promise<boolean>, []>(async () => true),
    },
    weeklySettlements: {
      hasPendingPayoutBadge: jest.fn<Promise<boolean>, []>(async () => true),
    },
  };
}

function createMockNotificationPort(): jest.Mocked<NotificationBadgePort> {
  return {
    getUnreadBadgeSummary: jest.fn<Promise<NotificationBadgeSummary>, [string, string[]]>(
      async () => ({
        unreadCount: 4,
        parentUrgentCard: {
          id: 'ntc_parent_1',
          studentProfileId: 'stu_12345678',
          tagCode: 'LEAVE_APPROVED',
          titleZh: 'Leave approved (ZH)',
          titleEn: 'Leave approved',
          summaryZh: 'Saturday piano leave confirmed (ZH)',
          summaryEn: 'Saturday piano leave confirmed',
          severity: 'urgent',
          urgentCount: 1,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
        teacherRecentCard: {
          id: 'ntc_teach_01',
          tagCode: 'SUB_ASSIGNED',
          titleZh: 'Substitute assigned (ZH)',
          titleEn: 'Substitute assigned',
          severity: 'warning',
          unreadCount: 2,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      })
    ),
  };
}

describe('HomeBadgeService', () => {
  it('validates HomeBadgesQuerySchema defaults and allowed scopes', () => {
    expect(HomeBadgesQuerySchema.parse({})).toEqual({ scope: 'all' });
    expect(HomeBadgesQuerySchema.parse({ scope: 'notifications' })).toEqual({
      scope: 'notifications',
    });
    expect(() => HomeBadgesQuerySchema.parse({ scope: 'invalid' })).toThrow();
  });

  it('skips all ops probes and returns opsBadges=null for pure parent/teacher accounts', async () => {
    const notificationBadgePort = createMockNotificationPort();
    const opsBadgeProbes = createMockProbes();
    const service = new HomeBadgeService({ notificationBadgePort, opsBadgeProbes });

    const parentTeacherIdentity: RoleResolutionSnapshot = {
      accountId: 'acc_pt_00001',
      primaryRole: 'teacher',
      effectiveRoles: ['teacher', 'parent'],
      adminAccount: null,
      monitorProfile: null,
      teacherProfile: { id: 'tch_00000001', displayName: 'Teacher A', status: 'ACTIVE' },
    };

    const result = await service.getHomeBadges(parentTeacherIdentity, 'all');

    expect(notificationBadgePort.getUnreadBadgeSummary).toHaveBeenCalledWith('acc_pt_00001', [
      'teacher',
      'parent',
    ]);
    expect(result.notificationBell.unreadTotal).toBe(4);
    expect(result.homeNotices.parentUrgentCard?.id).toBe('ntc_parent_1');
    expect(result.homeNotices.teacherScheduleNotice?.id).toBe('ntc_teach_01');
    expect(result.opsBadges).toBeNull();
    expect(opsBadgeProbes.dispatch.hasPendingDispatchBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.courseOrders.hasPendingBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.refundOrders.hasPendingBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.transfers.hasPendingMonitorBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.transfers.hasPendingAdminAuditBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.transfers.hasAbnormalRollbackBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.weeklySettlements.hasPendingPayoutBadge).not.toHaveBeenCalled();
  });

  it('skips all ops probes when scope=notifications even for permanent primary admin', async () => {
    const notificationBadgePort = createMockNotificationPort();
    const opsBadgeProbes = createMockProbes();
    const service = new HomeBadgeService({ notificationBadgePort, opsBadgeProbes });

    const masterAdminIdentity: RoleResolutionSnapshot = {
      accountId: 'acc_master01',
      primaryRole: 'admin',
      effectiveRoles: ['admin', 'monitor'],
      adminAccount: { id: 'adm_master01', displayName: 'Master', isPermanentPrimary: true },
      monitorProfile: { id: 'mon_master01', displayName: 'Master Mon', status: 'ACTIVE' },
      teacherProfile: null,
    };

    const result = await service.getHomeBadges(masterAdminIdentity, 'notifications');

    expect(result.opsBadges).toBeNull();
    expect(notificationBadgePort.getUnreadBadgeSummary).toHaveBeenCalledTimes(1);
    expect(opsBadgeProbes.dispatch.hasPendingDispatchBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.transfers.hasPendingAdminAuditBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.weeklySettlements.hasPendingPayoutBadge).not.toHaveBeenCalled();
  });

  it('scopes monitor-only probes to monitorProfile.id and short-circuits admin-only probes', async () => {
    const notificationBadgePort = createMockNotificationPort();
    const opsBadgeProbes = createMockProbes();
    const service = new HomeBadgeService({ notificationBadgePort, opsBadgeProbes });

    const monitorIdentity: RoleResolutionSnapshot = {
      accountId: 'acc_mon_0001',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor', 'parent'],
      adminAccount: null,
      monitorProfile: { id: 'mon_00000001', displayName: 'Monitor A', status: 'ACTIVE' },
      teacherProfile: null,
    };

    const result = await service.getHomeBadges(monitorIdentity, 'all');

    expect(result.opsBadges).toEqual({
      dailyDispatch: true,
      courseOrders: true,
      refundOrders: true,
      monitorTransferSubmit: true,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: false,
    });
    expect(opsBadgeProbes.dispatch.hasPendingDispatchBadge).toHaveBeenCalledWith('mon_00000001');
    expect(opsBadgeProbes.courseOrders.hasPendingBadge).toHaveBeenCalledWith('mon_00000001');
    expect(opsBadgeProbes.refundOrders.hasPendingBadge).toHaveBeenCalledWith('mon_00000001');
    expect(opsBadgeProbes.transfers.hasPendingMonitorBadge).toHaveBeenCalledWith('mon_00000001');
    expect(opsBadgeProbes.transfers.hasPendingAdminAuditBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.transfers.hasAbnormalRollbackBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.weeklySettlements.hasPendingPayoutBadge).not.toHaveBeenCalled();
  });

  it('short-circuits monitorTransferSubmit and primary-admin-only probes for 3-in-1 ordinary admin', async () => {
    const notificationBadgePort = createMockNotificationPort();
    const opsBadgeProbes = createMockProbes();
    const service = new HomeBadgeService({ notificationBadgePort, opsBadgeProbes });

    const ordinary3in1Admin: RoleResolutionSnapshot = {
      accountId: 'acc_3in1_ord',
      primaryRole: 'admin',
      effectiveRoles: ['admin', 'monitor', 'teacher', 'parent'],
      adminAccount: { id: 'adm_ord_0001', displayName: 'Ordinary Admin', isPermanentPrimary: false },
      monitorProfile: { id: 'mon_ord_0001', displayName: 'Co-Monitor', status: 'ACTIVE' },
      teacherProfile: { id: 'tch_ord_0001', displayName: 'Co-Teacher', status: 'ACTIVE' },
    };

    const result = await service.getHomeBadges(ordinary3in1Admin, 'all');

    expect(result.opsBadges).toEqual({
      dailyDispatch: true,
      courseOrders: true,
      refundOrders: true,
      monitorTransferSubmit: false,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: true,
    });
    expect(opsBadgeProbes.dispatch.hasPendingDispatchBadge).toHaveBeenCalledWith(undefined);
    expect(opsBadgeProbes.courseOrders.hasPendingBadge).toHaveBeenCalledWith(undefined);
    expect(opsBadgeProbes.refundOrders.hasPendingBadge).toHaveBeenCalledWith(undefined);
    expect(opsBadgeProbes.transfers.hasPendingMonitorBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.transfers.hasPendingAdminAuditBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.weeklySettlements.hasPendingPayoutBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.transfers.hasAbnormalRollbackBadge).toHaveBeenCalledTimes(1);
  });

  it('queries adminTransferAudit and weeklySettlements only for permanent primary admin', async () => {
    const notificationBadgePort = createMockNotificationPort();
    const opsBadgeProbes = createMockProbes();
    const service = new HomeBadgeService({ notificationBadgePort, opsBadgeProbes });

    const masterAdmin: RoleResolutionSnapshot = {
      accountId: 'acc_master02',
      primaryRole: 'admin',
      effectiveRoles: ['admin', 'monitor'],
      adminAccount: { id: 'adm_master02', displayName: 'Primary Admin', isPermanentPrimary: true },
      monitorProfile: { id: 'mon_master02', displayName: 'Co-Monitor', status: 'ACTIVE' },
      teacherProfile: null,
    };

    const result = await service.getHomeBadges(masterAdmin, 'all');

    expect(result.opsBadges).toEqual({
      dailyDispatch: true,
      courseOrders: true,
      refundOrders: true,
      monitorTransferSubmit: false,
      adminTransferAudit: true,
      weeklySettlements: true,
      abnormalRollback: true,
    });
    expect(opsBadgeProbes.transfers.hasPendingMonitorBadge).not.toHaveBeenCalled();
    expect(opsBadgeProbes.transfers.hasPendingAdminAuditBadge).toHaveBeenCalledTimes(1);
    expect(opsBadgeProbes.weeklySettlements.hasPendingPayoutBadge).toHaveBeenCalledTimes(1);
    expect(opsBadgeProbes.transfers.hasAbnormalRollbackBadge).toHaveBeenCalledTimes(1);
  });

  it('defaults unwired optional probes to false', async () => {
    const partialProbes: OpsBadgeProbePorts = {
      dispatch: { hasPendingDispatchBadge: jest.fn(async () => true) },
    };
    const service = new HomeBadgeService({ opsBadgeProbes: partialProbes });

    const adminIdentity: RoleResolutionSnapshot = {
      accountId: 'acc_adm_min1',
      primaryRole: 'admin',
      effectiveRoles: ['admin'],
      adminAccount: { id: 'adm_min_0001', displayName: 'Primary', isPermanentPrimary: true },
      monitorProfile: null,
      teacherProfile: null,
    };

    const result = await service.getHomeBadges(adminIdentity, 'all');

    expect(result.notificationBell.unreadTotal).toBe(0);
    expect(result.homeNotices).toEqual({
      parentUrgentCard: null,
      teacherScheduleNotice: null,
    });
    expect(result.opsBadges).toEqual({
      dailyDispatch: true,
      courseOrders: false,
      refundOrders: false,
      monitorTransferSubmit: false,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: false,
    });
  });
});
