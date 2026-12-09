/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineStore } from 'pinia';
import { ref } from 'vue';
import { NotificationClient } from '@topeetop/sse-client';
import { registerSessionClearHook, type ApiRequestError } from '../api/auth';
import {
  fetchHomeBadges,
  fetchNotificationTicket,
  type BadgeScope,
  type HomeBadgesDto,
  type OpsBadgesDto,
  type RecentNoticeCard,
  type UrgentNoticeCard,
} from '../api/badges';

const BADGE_SYNC_CHANNEL = 'dream_badge_sync';
const LAST_EVENT_ID_KEYS = ['sse-last-event-id', 'topeetop-notification-last-id'] as const;

type BadgeBroadcastMessage =
  | { type: 'BADGE_STATE_SYNC'; scope: BadgeScope; dto: HomeBadgesDto }
  | { type: 'BADGE_REFRESH_SIGNAL'; scope: BadgeScope }
  | { type: 'ROLE_CONTEXT_INVALIDATED' };

interface BadgeSyncPayload {
  domains?: unknown;
}

function isNotificationsOnlyDomains(domains: unknown): boolean {
  return (
    Array.isArray(domains) &&
    domains.length > 0 &&
    domains.every((domain) => domain === 'notifications')
  );
}

function clearNotificationStorageKeys(): void {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
      for (const key of LAST_EVENT_ID_KEYS) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
}

export const useBadgeStore = defineStore('badge', () => {
  const unreadCount = ref<number>(0);
  const parentUrgentCard = ref<UrgentNoticeCard | null>(null);
  const teacherRecentCard = ref<RecentNoticeCard | null>(null);
  const opsBadges = ref<OpsBadgesDto | null>(null);
  const serverTime = ref<string | null>(null);
  const isLoading = ref<boolean>(false);
  const connectionWarning = ref<boolean>(false);

  let reqSeq = 0;
  let activeAbortController: AbortController | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingScope: BadgeScope | null = null;
  let client: NotificationClient | null = null;
  let channel: BroadcastChannel | null = null;
  let reconnectFailures = 0;
  let roleInvalidatedCallback: (() => Promise<void>) | undefined;
  let unregisterSessionHook: (() => void) | null = null;

  function applyBadgesDto(dto: HomeBadgesDto, scope: BadgeScope): void {
    unreadCount.value = dto.notificationBell?.unreadTotal ?? 0;
    parentUrgentCard.value = dto.homeNotices?.parentUrgentCard ?? null;
    teacherRecentCard.value = dto.homeNotices?.teacherScheduleNotice ?? null;
    if (scope === 'all' || dto.opsBadges !== null) {
      opsBadges.value = dto.opsBadges ?? null;
    }
    serverTime.value = dto.serverTime ?? null;
  }

  function postBroadcast(message: BadgeBroadcastMessage): void {
    if (!channel) return;
    try {
      channel.postMessage(message);
    } catch {
      // Ignore BroadcastChannel post errors
    }
  }

  function ensureBroadcastChannel(): void {
    if (channel || typeof BroadcastChannel === 'undefined') {
      return;
    }
    channel = new BroadcastChannel(BADGE_SYNC_CHANNEL);
    channel.onmessage = (event: MessageEvent<BadgeBroadcastMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'BADGE_STATE_SYNC' && msg.dto) {
        reqSeq += 1;
        applyBadgesDto(msg.dto, msg.scope ?? 'all');
      } else if (msg.type === 'BADGE_REFRESH_SIGNAL') {
        scheduleRefresh(msg.scope ?? 'all');
      } else if (msg.type === 'ROLE_CONTEXT_INVALIDATED') {
        void (async () => {
          if (roleInvalidatedCallback) {
            await roleInvalidatedCallback();
          }
          await refresh('all');
        })();
      }
    };
  }

  async function refresh(scope: BadgeScope = 'all'): Promise<void> {
    reqSeq += 1;
    const mySeq = reqSeq;

    if (activeAbortController) {
      activeAbortController.abort();
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeAbortController = controller;
    isLoading.value = true;

    try {
      const dto = await fetchHomeBadges(scope, controller?.signal);
      if (mySeq !== reqSeq || controller?.signal.aborted) {
        return;
      }
      applyBadgesDto(dto, scope);
      postBroadcast({ type: 'BADGE_STATE_SYNC', scope, dto });
    } catch (error: unknown) {
      if (controller?.signal.aborted || (error as { name?: string })?.name === 'AbortError') {
        return;
      }
      console.warn('[BadgeStore] refresh failed:', error);
    } finally {
      if (mySeq === reqSeq) {
        isLoading.value = false;
        if (activeAbortController === controller) {
          activeAbortController = null;
        }
      }
    }
  }

  function scheduleRefresh(scope: BadgeScope = 'all', delayMs = 350): void {
    pendingScope = pendingScope === 'all' || scope === 'all' ? 'all' : 'notifications';
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      const targetScope = pendingScope ?? scope;
      pendingScope = null;
      debounceTimer = null;
      void refresh(targetScope);
    }, delayMs);
  }

  function initRealtimeBadges(onRoleInvalidated?: () => Promise<void>): void {
    if (onRoleInvalidated) {
      roleInvalidatedCallback = onRoleInvalidated;
    }
    ensureBroadcastChannel();

    if (!unregisterSessionHook) {
      unregisterSessionHook = registerSessionClearHook(() => {
        destroyRealtimeBadges();
      });
    }

    if (client) {
      return;
    }

    client = new NotificationClient({
      sseEndpoint: '/api/notification/v1/events',
      autoSyncPointer: true,
      visibilityReconnectDelay: 500,
      getTicketFn: async (lastId) => {
        try {
          const ticket = await fetchNotificationTicket(lastId ?? undefined);
          return ticket || null;
        } catch (error: unknown) {
          const status = (error as ApiRequestError)?.response?.status;
          if (status === 401 || status === 403) {
            return null;
          }
          // Transient 5xx or network error: return null so client sleeps without forcing logout
          return null;
        }
      },
      onStateChange: (newState: string) => {
        if (newState === 'OPEN') {
          reconnectFailures = 0;
          connectionWarning.value = false;
        }
      },
      onDisconnected: () => {
        reconnectFailures += 1;
        const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
        if (reconnectFailures >= 2 && isOffline) {
          connectionWarning.value = true;
        }
      },
      onSyncRequired: () => {
        void refresh('all');
      },
    });

    client.eventBus.on('BADGE_SYNC', (payload?: BadgeSyncPayload) => {
      const scope: BadgeScope = isNotificationsOnlyDomains(payload?.domains)
        ? 'notifications'
        : 'all';
      scheduleRefresh(scope);
    });

    client.eventBus.on('ROLE_CONTEXT_INVALIDATED', () => {
      void (async () => {
        if (roleInvalidatedCallback) {
          await roleInvalidatedCallback();
        }
        postBroadcast({ type: 'ROLE_CONTEXT_INVALIDATED' });
        await refresh('all');
      })();
    });

    client.start();
  }

  function destroyRealtimeBadges(): void {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingScope = null;

    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }

    if (client) {
      client.destroy();
      client = null;
    }

    if (channel) {
      channel.close();
      channel = null;
    }

    if (unregisterSessionHook) {
      unregisterSessionHook();
      unregisterSessionHook = null;
    }

    clearNotificationStorageKeys();

    unreadCount.value = 0;
    parentUrgentCard.value = null;
    teacherRecentCard.value = null;
    opsBadges.value = null;
    serverTime.value = null;
    isLoading.value = false;
    connectionWarning.value = false;
    reconnectFailures = 0;
    roleInvalidatedCallback = undefined;
  }

  return {
    unreadCount,
    parentUrgentCard,
    teacherRecentCard,
    opsBadges,
    serverTime,
    isLoading,
    connectionWarning,
    refresh,
    scheduleRefresh,
    initRealtimeBadges,
    destroyRealtimeBadges,
  };
});
