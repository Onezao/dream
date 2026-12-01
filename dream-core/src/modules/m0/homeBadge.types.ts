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

export interface OpsBadgeProbePorts {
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
