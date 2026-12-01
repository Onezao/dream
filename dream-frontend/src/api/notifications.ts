/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request, type ApiResponse } from './auth';

export type NotificationFilter = 'ALL' | 'UNREAD';
export type NotificationBusinessView = 'PARENT' | 'TEACHER' | 'MONITOR' | 'GROUP_MASTER' | 'ADMIN';
export type NotificationCardSurface = 'URGENT_RED' | 'WARNING_YELLOW' | 'NEUTRAL';
export type NotificationReadStatus = 'UNREAD' | 'READ';
export type ControlledNotificationTag =
  | 'LESSON_CHANGE'
  | 'SCHEDULE_CONFLICT'
  | 'CLASS_REMINDER'
  | 'ATTENDANCE_ALERT'
  | 'RENEWAL_NOTICE'
  | 'REFUND_NOTICE'
  | 'TRANSFER_NOTICE'
  | 'PAYOUT_NOTICE'
  | 'LEARNING_SYNC'
  | 'ACCOUNT_SECURITY';

export interface NotificationInboxItemDto {
  id: string;
  recipientAccountId: string;
  businessView: NotificationBusinessView;
  controlledTag: ControlledNotificationTag;
  cardSurface: NotificationCardSurface;
  readStatus: NotificationReadStatus;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  actionLabelZh: string | null;
  actionLabelEn: string | null;
  actionTargetRoute: string | null;
  targetEntityType: string | null;
  targetEntityId: string | null;
  createdAt: string;
  readStateUpdatedAt: string | null;
  primaryLanguage: 'en' | 'zh';
  orderedParagraphs: [string, string];
}

export interface NotificationInboxResultDto {
  items: NotificationInboxItemDto[];
  total: number;
  page: number;
  pageSize: number;
  unreadCount: number;
  urgentRedUnreadCount: number;
  hasUnreadUrgentRed: boolean;
}

export type ResolveNotificationActionResultDto =
  | {
      allowed: false;
      reasonCode: 'NO_PERMISSION';
      messageKey: 'notification.fallback.noPermission';
    }
  | {
      allowed: true;
      route: string;
    }
  | {
      allowed: true;
      fallbackRoute: string;
      fallbackToastKey: 'notification.fallback.targetUpdated';
    };

function unwrapData<T>(res: ApiResponse<T> | T): T {
  if (res && typeof res === 'object' && 'data' in res && res.data !== undefined) {
    return res.data;
  }
  return res as T;
}

export async function fetchNotificationsInbox(params: {
  filter?: NotificationFilter;
  page?: number;
  pageSize?: number;
}): Promise<NotificationInboxResultDto> {
  const search = new URLSearchParams();
  if (params.filter) search.set('filter', params.filter);
  if (params.page) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const res = await request<ApiResponse<NotificationInboxResultDto> | NotificationInboxResultDto>(
    `/api/dream/v1/notifications?${search.toString()}`,
    { method: 'GET' }
  );
  return unwrapData(res);
}

export async function markNotificationRead(id: string): Promise<NotificationInboxItemDto> {
  const res = await request<ApiResponse<NotificationInboxItemDto> | NotificationInboxItemDto>(
    `/api/dream/v1/notifications/${encodeURIComponent(id)}/read`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return unwrapData(res);
}

export async function markNotificationUnread(id: string): Promise<NotificationInboxItemDto> {
  const res = await request<ApiResponse<NotificationInboxItemDto> | NotificationInboxItemDto>(
    `/api/dream/v1/notifications/${encodeURIComponent(id)}/unread`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return unwrapData(res);
}

export async function markAllNotificationsRead(
  confirmUrgentRed?: boolean
): Promise<{ updatedCount: number }> {
  const res = await request<ApiResponse<{ updatedCount: number }> | { updatedCount: number }>(
    '/api/dream/v1/notifications/read-all',
    {
      method: 'POST',
      body: JSON.stringify(confirmUrgentRed ? { confirmUrgentRed: true } : {}),
    }
  );
  return unwrapData(res);
}

export async function resolveNotificationAction(
  id: string
): Promise<ResolveNotificationActionResultDto> {
  const res = await request<
    ApiResponse<ResolveNotificationActionResultDto> | ResolveNotificationActionResultDto
  >(`/api/dream/v1/notifications/${encodeURIComponent(id)}/resolve-action`, {
    method: 'GET',
  });
  return unwrapData(res);
}
