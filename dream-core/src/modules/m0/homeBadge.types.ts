/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';

export const HomeBadgesQuerySchema = z.object({
  scope: z.enum(['notifications', 'all']).default('all'),
});
export type HomeBadgesQueryInput = z.infer<typeof HomeBadgesQuerySchema>;

export interface UrgentNoticeCard {
  id: string;
  studentProfileId: string | null;
  tagCode: string;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  severity: 'urgent' | 'warning' | 'normal';
  urgentCount: number;
  createdAt: string;
}

export interface RecentNoticeCard {
  id: string;
  tagCode: string;
  titleZh: string;
  titleEn: string;
  severity: 'urgent' | 'warning' | 'normal';
  unreadCount: number;
  createdAt: string;
}

export interface NotificationBadgeSummary {
  unreadCount: number;
  parentUrgentCard: UrgentNoticeCard | null;
  teacherRecentCard: RecentNoticeCard | null;
}

export interface NotificationBadgePort {
  getUnreadBadgeSummary(
    accountId: string,
    effectiveRoles: string[]
  ): Promise<NotificationBadgeSummary>;
}

export type OpsBadgeScopeInput =
  | { kind: 'admin'; isMasterAdmin: boolean }
  | { kind: 'monitor'; monitorProfileId: string; accountId: string };

export interface OpsBadgeProbePorts {
  resolveOpsBadges?(input: OpsBadgeScopeInput): Promise<OpsBadgesDto>;
  dispatch?: {
    hasPendingDispatchBadge(monitorProfileId?: string): Promise<boolean>;
  };
  courseOrders?: {
    hasPendingBadge(monitorProfileId?: string): Promise<boolean>;
  };
  refundOrders?: {
    hasPendingBadge(monitorProfileId?: string): Promise<boolean>;
  };
  transfers?: {
    hasPendingMonitorBadge(monitorProfileId: string): Promise<boolean>;
    hasPendingAdminAuditBadge(): Promise<boolean>;
    hasAbnormalRollbackBadge(): Promise<boolean>;
  };
  weeklySettlements?: {
    hasPendingPayoutBadge(): Promise<boolean>;
  };
}

export interface OpsBadgesDto {
  dailyDispatch: boolean;
  courseOrders: boolean;
  refundOrders: boolean;
  monitorTransferSubmit: boolean;
  adminTransferAudit: boolean;
  weeklySettlements: boolean;
  abnormalRollback: boolean;
}

export type HomeBadgeRoleTier = 'admin:master' | 'admin:regular' | 'monitor' | 'non_ops';

export interface HomeBadgeFetchMetrics {
  scope: 'notifications' | 'all';
  roleTier: HomeBadgeRoleTier;
  notificationsMs: number;
  opsBadgesMs: number | null;
  totalMs: number;
}

export interface HomeBadgeFetchResult {
  data: HomeBadgesDto;
  metrics: HomeBadgeFetchMetrics;
}

export interface HomeBadgesDto {
  notificationBell: {
    unreadTotal: number;
  };
  homeNotices: {
    parentUrgentCard: UrgentNoticeCard | null;
    teacherScheduleNotice: RecentNoticeCard | null;
  };
  opsBadges: OpsBadgesDto | null;
  serverTime: string;
}
