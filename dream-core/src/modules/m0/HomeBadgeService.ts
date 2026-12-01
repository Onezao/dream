/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { RoleResolutionSnapshot } from '../identity/identity.types.js';
import type {
  HomeBadgesDto,
  NotificationBadgePort,
  NotificationBadgeSummary,
  OpsBadgeProbePorts,
} from './homeBadge.types.js';

export interface HomeBadgeServiceDeps {
  notificationBadgePort?: NotificationBadgePort;
  opsBadgeProbes?: OpsBadgeProbePorts;
}

const DEFAULT_NOTIFICATION_PORT: NotificationBadgePort = {
  async getUnreadBadgeSummary(): Promise<NotificationBadgeSummary> {
    return {
      unreadCount: 0,
      parentUrgentCard: null,
      teacherRecentCard: null,
    };
  },
};

/**
 * Aggregates top-bar unread bell count, home representative notice cards, and
 * role-scoped workspace action badges with two-tier query pruning.
 */
export class HomeBadgeService {
  private readonly notificationBadgePort: NotificationBadgePort;
  private readonly opsBadgeProbes: OpsBadgeProbePorts;

  constructor(deps: HomeBadgeServiceDeps = {}) {
    this.notificationBadgePort = deps.notificationBadgePort ?? DEFAULT_NOTIFICATION_PORT;
    this.opsBadgeProbes = deps.opsBadgeProbes ?? {};
  }

  async getHomeBadges(
    identity: RoleResolutionSnapshot,
    scope: 'notifications' | 'all' = 'all'
  ): Promise<HomeBadgesDto> {
    const noticePromise = this.notificationBadgePort.getUnreadBadgeSummary(
      identity.accountId,
      identity.effectiveRoles
    );

    const isOpsUser =
      identity.effectiveRoles.includes('monitor') ||
      identity.effectiveRoles.includes('admin');

    if (scope === 'notifications' || !isOpsUser) {
      const notices = await noticePromise;
      return {
        notificationBell: {
          unreadTotal: notices.unreadCount,
        },
        homeNotices: {
          parentUrgentCard: notices.parentUrgentCard,
          teacherScheduleNotice: notices.teacherRecentCard,
        },
        opsBadges: null,
        serverTime: new Date().toISOString(),
      };
    }

    const isAdmin = identity.effectiveRoles.includes('admin');
    const isMasterAdmin = Boolean(identity.adminAccount?.isPermanentPrimary);
    const monitorId = identity.monitorProfile?.id;
    const scopeMonitorId = isAdmin ? undefined : monitorId;

    const [
      notices,
      dailyDispatch,
      courseOrders,
      refundOrders,
      monitorTransferSubmit,
      adminTransferAudit,
      weeklySettlements,
      abnormalRollback,
    ] = await Promise.all([
      noticePromise,
      this.opsBadgeProbes.dispatch?.hasPendingDispatchBadge(scopeMonitorId) ??
        Promise.resolve(false),
      this.opsBadgeProbes.courseOrders?.hasPendingBadge(scopeMonitorId) ??
        Promise.resolve(false),
      this.opsBadgeProbes.refundOrders?.hasPendingBadge(scopeMonitorId) ??
        Promise.resolve(false),
      !isAdmin && monitorId
        ? (this.opsBadgeProbes.transfers?.hasPendingMonitorBadge(monitorId) ??
          Promise.resolve(false))
        : Promise.resolve(false),
      isAdmin && isMasterAdmin
        ? (this.opsBadgeProbes.transfers?.hasPendingAdminAuditBadge() ??
          Promise.resolve(false))
        : Promise.resolve(false),
      isAdmin && isMasterAdmin
        ? (this.opsBadgeProbes.weeklySettlements?.hasPendingPayoutBadge() ??
          Promise.resolve(false))
        : Promise.resolve(false),
      isAdmin
        ? (this.opsBadgeProbes.transfers?.hasAbnormalRollbackBadge() ??
          Promise.resolve(false))
        : Promise.resolve(false),
    ]);

    return {
      notificationBell: {
        unreadTotal: notices.unreadCount,
      },
      homeNotices: {
        parentUrgentCard: notices.parentUrgentCard,
        teacherScheduleNotice: notices.teacherRecentCard,
      },
      opsBadges: {
        dailyDispatch,
        courseOrders,
        refundOrders,
        monitorTransferSubmit,
        adminTransferAudit,
        weeklySettlements,
        abnormalRollback,
      },
      serverTime: new Date().toISOString(),
    };
  }
}
