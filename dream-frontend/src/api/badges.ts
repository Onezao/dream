/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request, type ApiResponse } from './auth';

export type BadgeScope = 'notifications' | 'all';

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

export async function fetchHomeBadges(
  scope: BadgeScope = 'all',
  signal?: AbortSignal
): Promise<HomeBadgesDto> {
  const query = encodeURIComponent(scope);
  const res = await request<ApiResponse<HomeBadgesDto> | HomeBadgesDto>(
    `/api/dream/v1/me/home-badges?scope=${query}`,
    {
      method: 'GET',
      signal,
    }
  );
  if (res && typeof res === 'object' && 'data' in res && res.data) {
    return res.data;
  }
  return res as HomeBadgesDto;
}

export async function fetchNotificationTicket(since?: string): Promise<string> {
  const res = await request<ApiResponse<{ ticket: string }> | { ticket: string }>(
    '/api/notification/v1/ticket',
    {
      method: 'POST',
      body: JSON.stringify(since ? { since } : {}),
    }
  );
  if (res && typeof res === 'object' && 'data' in res && res.data?.ticket) {
    return res.data.ticket;
  }
  if (res && typeof res === 'object' && 'ticket' in res && typeof res.ticket === 'string') {
    return res.ticket;
  }
  return '';
}
