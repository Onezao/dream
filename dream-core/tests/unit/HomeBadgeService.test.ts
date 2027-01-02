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

  it('uses resolveOpsBadges fast path for master admin, regular admin, and monitor without calling legacy probes', async () => {
    const notificationBadgePort = createMockNotificationPort();
    const legacyProbes = createMockProbes();
    const resolveOpsBadges = jest.fn(async () => ({
      dailyDispatch: true,
      courseOrders: false,
      refundOrders: false,
      monitorTransferSubmit: false,
      adminTransferAudit: true,
      weeklySettlements: true,
      abnormalRollback: false,
    }));
    const service = new HomeBadgeService({
      notificationBadgePort,
      opsBadgeProbes: {
        ...legacyProbes,
        resolveOpsBadges,
      },
    });

    const masterAdmin: RoleResolutionSnapshot = {
      accountId: 'acc_master03',
      primaryRole: 'admin',
      effectiveRoles: ['admin', 'monitor'],
      adminAccount: { id: 'adm_master03', displayName: 'Primary', isPermanentPrimary: true },
      monitorProfile: { id: 'mon_master03', displayName: 'Co-Mon', status: 'ACTIVE' },
      teacherProfile: null,
    };

    const masterResult = await service.getHomeBadges(masterAdmin, 'all');
    expect(resolveOpsBadges).toHaveBeenCalledWith({ kind: 'admin', isMasterAdmin: true });
    expect(masterResult.opsBadges?.adminTransferAudit).toBe(true);
    expect(legacyProbes.dispatch.hasPendingDispatchBadge).not.toHaveBeenCalled();
    expect(legacyProbes.courseOrders.hasPendingBadge).not.toHaveBeenCalled();
    expect(legacyProbes.refundOrders.hasPendingBadge).not.toHaveBeenCalled();
    expect(legacyProbes.transfers.hasPendingMonitorBadge).not.toHaveBeenCalled();
    expect(legacyProbes.transfers.hasPendingAdminAuditBadge).not.toHaveBeenCalled();
    expect(legacyProbes.transfers.hasAbnormalRollbackBadge).not.toHaveBeenCalled();
    expect(legacyProbes.weeklySettlements.hasPendingPayoutBadge).not.toHaveBeenCalled();

    resolveOpsBadges.mockClear();
    const regularAdmin: RoleResolutionSnapshot = {
      accountId: 'acc_ord_0003',
      primaryRole: 'admin',
      effectiveRoles: ['admin'],
      adminAccount: { id: 'adm_ord_0003', displayName: 'Ordinary', isPermanentPrimary: false },
      monitorProfile: null,
      teacherProfile: null,
    };
    await service.getHomeBadges(regularAdmin, 'all');
    expect(resolveOpsBadges).toHaveBeenCalledWith({ kind: 'admin', isMasterAdmin: false });

    resolveOpsBadges.mockClear();
    const monitorIdentity: RoleResolutionSnapshot = {
      accountId: 'acc_mon_0003',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor'],
      adminAccount: null,
      monitorProfile: { id: 'mon_00000003', displayName: 'Monitor C', status: 'ACTIVE' },
      teacherProfile: null,
    };
    await service.getHomeBadges(monitorIdentity, 'all');
    expect(resolveOpsBadges).toHaveBeenCalledWith({
      kind: 'monitor',
      monitorProfileId: 'mon_00000003',
      accountId: 'acc_mon_0003',
    });

    resolveOpsBadges.mockClear();
    const monitorWithoutProfile: RoleResolutionSnapshot = {
      accountId: 'acc_mon_none',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor'],
      adminAccount: null,
      monitorProfile: null,
      teacherProfile: null,
    };
    const emptyMonResult = await service.getHomeBadges(monitorWithoutProfile, 'all');
    expect(resolveOpsBadges).not.toHaveBeenCalled();
    expect(emptyMonResult.opsBadges).toEqual({
      dailyDispatch: false,
      courseOrders: false,
      refundOrders: false,
      monitorTransferSubmit: false,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: false,
    });

    resolveOpsBadges.mockClear();
    const notifOnlyResult = await service.getHomeBadges(masterAdmin, 'notifications');
    expect(notifOnlyResult.opsBadges).toBeNull();
    expect(resolveOpsBadges).not.toHaveBeenCalled();

    const parentIdentity: RoleResolutionSnapshot = {
      accountId: 'acc_par_0003',
      primaryRole: 'parent',
      effectiveRoles: ['parent'],
      adminAccount: null,
      monitorProfile: null,
      teacherProfile: null,
    };
    const parentResult = await service.getHomeBadges(parentIdentity, 'all');
    expect(parentResult.opsBadges).toBeNull();
    expect(resolveOpsBadges).not.toHaveBeenCalled();
  });

  it('returns accurate timing metrics with zero PII from getHomeBadgesWithMetrics', async () => {
    const notificationBadgePort = createMockNotificationPort();
    const resolveOpsBadges = jest.fn(async () => ({
      dailyDispatch: false,
      courseOrders: true,
      refundOrders: false,
      monitorTransferSubmit: false,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: false,
    }));
    const service = new HomeBadgeService({
      notificationBadgePort,
      opsBadgeProbes: { resolveOpsBadges },
    });

    const masterAdmin: RoleResolutionSnapshot = {
      accountId: 'acc_secret_01',
      primaryRole: 'admin',
      effectiveRoles: ['admin'],
      adminAccount: { id: 'adm_secret_01', displayName: 'Master Name', isPermanentPrimary: true },
      monitorProfile: null,
      teacherProfile: null,
    };

    const masterAll = await service.getHomeBadgesWithMetrics(masterAdmin, 'all');
    expect(Object.keys(masterAll.metrics).sort()).toEqual([
      'notificationsMs',
      'opsBadgesMs',
      'roleTier',
      'scope',
      'totalMs',
    ]);
    expect(masterAll.metrics.scope).toBe('all');
    expect(masterAll.metrics.roleTier).toBe('admin:master');
    expect(masterAll.metrics.notificationsMs).toBeGreaterThanOrEqual(0);
    expect(masterAll.metrics.opsBadgesMs).toBeGreaterThanOrEqual(0);
    expect(masterAll.metrics.totalMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(masterAll.metrics)).not.toContain('acc_secret_01');
    expect(JSON.stringify(masterAll.metrics)).not.toContain('Master Name');

    const masterNotifOnly = await service.getHomeBadgesWithMetrics(masterAdmin, 'notifications');
    expect(masterNotifOnly.metrics.scope).toBe('notifications');
    expect(masterNotifOnly.metrics.roleTier).toBe('admin:master');
    expect(masterNotifOnly.metrics.opsBadgesMs).toBeNull();
    expect(masterNotifOnly.data.opsBadges).toBeNull();

    const regularAdmin: RoleResolutionSnapshot = {
      ...masterAdmin,
      adminAccount: { id: 'adm_reg_01', displayName: 'Regular', isPermanentPrimary: false },
    };
    const regularAll = await service.getHomeBadgesWithMetrics(regularAdmin, 'all');
    expect(regularAll.metrics.roleTier).toBe('admin:regular');
    expect(regularAll.metrics.opsBadgesMs).toBeGreaterThanOrEqual(0);

    const monitorIdentity: RoleResolutionSnapshot = {
      accountId: 'acc_mon_met1',
      primaryRole: 'monitor',
      effectiveRoles: ['monitor'],
      adminAccount: null,
      monitorProfile: { id: 'mon_met_0001', displayName: 'Monitor', status: 'ACTIVE' },
      teacherProfile: null,
    };
    const monitorAll = await service.getHomeBadgesWithMetrics(monitorIdentity, 'all');
    expect(monitorAll.metrics.roleTier).toBe('monitor');
    expect(monitorAll.metrics.opsBadgesMs).toBeGreaterThanOrEqual(0);

    const parentIdentity: RoleResolutionSnapshot = {
      accountId: 'acc_par_met1',
      primaryRole: 'parent',
      effectiveRoles: ['parent'],
      adminAccount: null,
      monitorProfile: null,
      teacherProfile: null,
    };
    const parentAll = await service.getHomeBadgesWithMetrics(parentIdentity, 'all');
    expect(parentAll.metrics.roleTier).toBe('non_ops');
    expect(parentAll.metrics.opsBadgesMs).toBeNull();
    expect(parentAll.data.opsBadges).toBeNull();
  });
});
