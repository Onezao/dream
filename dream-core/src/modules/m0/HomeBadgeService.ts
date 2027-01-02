/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { RoleResolutionSnapshot } from '../identity/identity.types.js';
import type {
  HomeBadgeFetchResult,
  HomeBadgeRoleTier,
  HomeBadgesDto,
  NotificationBadgePort,
  NotificationBadgeSummary,
  OpsBadgeProbePorts,
  OpsBadgesDto,
} from './homeBadge.types.js';

const EMPTY_OPS_BADGES: OpsBadgesDto = {
  dailyDispatch: false,
  courseOrders: false,
  refundOrders: false,
  monitorTransferSubmit: false,
  adminTransferAudit: false,
  weeklySettlements: false,
  abnormalRollback: false,
};

function resolveRoleTier(identity: RoleResolutionSnapshot): HomeBadgeRoleTier {
  if (identity.effectiveRoles.includes('admin')) {
    return identity.adminAccount?.isPermanentPrimary ? 'admin:master' : 'admin:regular';
  }
  if (identity.effectiveRoles.includes('monitor')) {
    return 'monitor';
  }
  return 'non_ops';
}

function roundMs(durationMs: number): number {
  return Math.round(durationMs * 10) / 10;
}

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
    const { data } = await this.getHomeBadgesWithMetrics(identity, scope);
    return data;
  }

  async getHomeBadgesWithMetrics(
    identity: RoleResolutionSnapshot,
    scope: 'notifications' | 'all' = 'all'
  ): Promise<HomeBadgeFetchResult> {
    const totalStart = performance.now();
    const roleTier = resolveRoleTier(identity);
    const noticeStart = performance.now();
    let notificationsMs = 0;

    const noticePromise = this.notificationBadgePort
      .getUnreadBadgeSummary(identity.accountId, identity.effectiveRoles)
      .finally(() => {
        notificationsMs = roundMs(performance.now() - noticeStart);
      });

    if (scope === 'notifications' || roleTier === 'non_ops') {
      const notices = await noticePromise;
      return {
        data: {
          notificationBell: {
            unreadTotal: notices.unreadCount,
          },
          homeNotices: {
            parentUrgentCard: notices.parentUrgentCard,
            teacherScheduleNotice: notices.teacherRecentCard,
          },
          opsBadges: null,
          serverTime: new Date().toISOString(),
        },
        metrics: {
          scope,
          roleTier,
          notificationsMs,
          opsBadgesMs: null,
          totalMs: roundMs(performance.now() - totalStart),
        },
      };
    }

    const isAdmin = roleTier === 'admin:master' || roleTier === 'admin:regular';
    const isMasterAdmin = roleTier === 'admin:master';
    const monitorId = identity.monitorProfile?.id;
    const opsStart = performance.now();
    let opsBadgesMs: number | null = null;

    if (this.opsBadgeProbes.resolveOpsBadges) {
      const resolveOpsBadges = this.opsBadgeProbes.resolveOpsBadges;
      const opsPromise: Promise<OpsBadgesDto> = (
        isAdmin
          ? resolveOpsBadges({ kind: 'admin', isMasterAdmin })
          : monitorId
            ? resolveOpsBadges({
                kind: 'monitor',
                monitorProfileId: monitorId,
                accountId: identity.accountId,
              })
            : Promise.resolve({ ...EMPTY_OPS_BADGES })
      ).finally(() => {
        opsBadgesMs = roundMs(performance.now() - opsStart);
      });

      const [notices, opsBadges] = await Promise.all([noticePromise, opsPromise]);
      return {
        data: {
          notificationBell: {
            unreadTotal: notices.unreadCount,
          },
          homeNotices: {
            parentUrgentCard: notices.parentUrgentCard,
            teacherScheduleNotice: notices.teacherRecentCard,
          },
          opsBadges,
          serverTime: new Date().toISOString(),
        },
        metrics: {
          scope,
          roleTier,
          notificationsMs,
          opsBadgesMs,
          totalMs: roundMs(performance.now() - totalStart),
        },
      };
    }

    const scopeMonitorId = isAdmin ? undefined : monitorId;
    const opsPromise = Promise.all([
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
    ])
      .then(
        ([
          dailyDispatch,
          courseOrders,
          refundOrders,
          monitorTransferSubmit,
          adminTransferAudit,
          weeklySettlements,
          abnormalRollback,
        ]): OpsBadgesDto => ({
          dailyDispatch,
          courseOrders,
          refundOrders,
          monitorTransferSubmit,
          adminTransferAudit,
          weeklySettlements,
          abnormalRollback,
        })
      )
      .finally(() => {
        opsBadgesMs = roundMs(performance.now() - opsStart);
      });

    const [notices, opsBadges] = await Promise.all([noticePromise, opsPromise]);

    return {
      data: {
        notificationBell: {
          unreadTotal: notices.unreadCount,
        },
        homeNotices: {
          parentUrgentCard: notices.parentUrgentCard,
          teacherScheduleNotice: notices.teacherRecentCard,
        },
        opsBadges,
        serverTime: new Date().toISOString(),
      },
      metrics: {
        scope,
        roleTier,
        notificationsMs,
        opsBadgesMs,
        totalMs: roundMs(performance.now() - totalStart),
      },
    };
  }
}
