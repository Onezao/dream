/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { setActivePinia, createPinia } from 'pinia';
import { useBadgeStore } from '../src/stores/badge';
import { useAuthStore } from '../src/stores/auth';
import * as badgesApi from '../src/api/badges';
import type { HomeBadgesDto } from '../src/api/badges';

type BusHandler = (payload?: unknown) => void;

interface MockClientInstance {
  options: Record<string, unknown>;
  eventBus: {
    on: jest.Mock;
    off: jest.Mock;
    emit: (event: string, payload?: unknown) => void;
    handlers: Map<string, Set<BusHandler>>;
  };
  start: jest.Mock;
  destroy: jest.Mock;
}

const mockClientInstances: MockClientInstance[] = [];

jest.mock('@topeetop/sse-client', () => {
  return {
    NotificationClient: jest.fn().mockImplementation((options: Record<string, unknown>) => {
      const handlers = new Map<string, Set<BusHandler>>();
      const instance: MockClientInstance = {
        options,
        eventBus: {
          handlers,
          on: jest.fn((event: string, cb: BusHandler) => {
            if (!handlers.has(event)) handlers.set(event, new Set());
            handlers.get(event)!.add(cb);
          }),
          off: jest.fn((event: string, cb: BusHandler) => {
            handlers.get(event)?.delete(cb);
          }),
          emit: (event: string, payload?: unknown) => {
            handlers.get(event)?.forEach((cb) => cb(payload));
          },
        },
        start: jest.fn(),
        destroy: jest.fn(),
      };
      mockClientInstances.push(instance);
      return instance;
    }),
  };
});

jest.mock('../src/api/badges', () => ({
  fetchHomeBadges: jest.fn(),
  fetchNotificationTicket: jest.fn(),
}));

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    logout: jest.fn().mockResolvedValue({}),
  };
});

function makeHomeBadges(overrides: Partial<HomeBadgesDto> = {}): HomeBadgesDto {
  return {
    notificationBell: { unreadTotal: 3 },
    homeNotices: {
      parentUrgentCard: null,
      teacherScheduleNotice: null,
    },
    opsBadges: {
      dailyDispatch: true,
      courseOrders: false,
      refundOrders: false,
      monitorTransferSubmit: false,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: false,
    },
    serverTime: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('badgeStore & NotificationClient singleton', () => {
  let mockStorage: Record<string, string>;
  let mockChannels: Array<{
    name: string;
    onmessage: ((ev: MessageEvent) => void) | null;
    postMessage: jest.Mock;
    close: jest.Mock;
  }>;

  beforeEach(() => {
    jest.useFakeTimers();
    setActivePinia(createPinia());
    jest.clearAllMocks();
    mockClientInstances.length = 0;

    mockStorage = {};
    Object.defineProperty(global, 'localStorage', {
      value: {
        getItem: jest.fn((key: string) => mockStorage[key] ?? null),
        setItem: jest.fn((key: string, value: string) => {
          mockStorage[key] = String(value);
        }),
        removeItem: jest.fn((key: string) => {
          delete mockStorage[key];
        }),
        clear: jest.fn(() => {
          for (const key of Object.keys(mockStorage)) {
            delete mockStorage[key];
          }
        }),
      },
      writable: true,
      configurable: true,
    });

    mockChannels = [];
    Object.defineProperty(global, 'BroadcastChannel', {
      value: jest.fn().mockImplementation((name: string) => {
        const ch = {
          name,
          onmessage: null as ((ev: MessageEvent) => void) | null,
          postMessage: jest.fn(),
          close: jest.fn(),
        };
        mockChannels.push(ch);
        return ch;
      }),
      writable: true,
      configurable: true,
    });

    Object.defineProperty(global, 'navigator', {
      value: { onLine: true },
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    const store = useBadgeStore();
    store.destroyRealtimeBadges();
    jest.useRealTimers();
  });

  it('aborts previous in-flight request and ignores stale out-of-order responses via reqSeq', async () => {
    let resolveFirst!: (val: HomeBadgesDto) => void;
    let resolveSecond!: (val: HomeBadgesDto) => void;
    const signals: Array<AbortSignal | undefined> = [];

    (badgesApi.fetchHomeBadges as jest.Mock)
      .mockImplementationOnce((_scope, signal?: AbortSignal) => {
        signals.push(signal);
        return new Promise<HomeBadgesDto>((resolve) => {
          resolveFirst = resolve;
        });
      })
      .mockImplementationOnce((_scope, signal?: AbortSignal) => {
        signals.push(signal);
        return new Promise<HomeBadgesDto>((resolve) => {
          resolveSecond = resolve;
        });
      });

    const store = useBadgeStore();
    const p1 = store.refresh('all');
    const p2 = store.refresh('notifications');

    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    // Resolve newer request first
    resolveSecond(
      makeHomeBadges({
        notificationBell: { unreadTotal: 7 },
        opsBadges: null,
        serverTime: '2026-12-01T01:00:00.000Z',
      })
    );
    await p2;
    expect(store.unreadCount).toBe(7);

    // Resolve older request later (stale) — must be ignored
    resolveFirst(
      makeHomeBadges({
        notificationBell: { unreadTotal: 99 },
        serverTime: '2026-12-01T00:00:00.000Z',
      })
    );
    await p1;

    expect(store.unreadCount).toBe(7);
    expect(store.serverTime).toBe('2026-12-01T01:00:00.000Z');
  });

  it('initializes singleton NotificationClient and routes BADGE_SYNC domains to notifications vs all', async () => {
    (badgesApi.fetchHomeBadges as jest.Mock).mockResolvedValue(makeHomeBadges());

    const store = useBadgeStore();
    store.initRealtimeBadges();
    store.initRealtimeBadges(); // second call must not create another client

    expect(mockClientInstances).toHaveLength(1);
    const client = mockClientInstances[0];
    expect(client.options.sseEndpoint).toBe('/api/sse/v1/events');
    expect(client.options.autoSyncPointer).toBe(true);
    expect(client.options.visibilityReconnectDelay).toBe(500);
    expect(client.start).toHaveBeenCalledTimes(1);

    (badgesApi.fetchNotificationTicket as jest.Mock).mockResolvedValue('ticket-1');
    const getTicketFn = client.options.getTicketFn as (
      lastEventId: string | null
    ) => Promise<string | null>;
    await expect(getTicketFn('evt-42')).resolves.toBe('ticket-1');
    expect(badgesApi.fetchNotificationTicket).toHaveBeenCalledWith('evt-42');

    // notifications-only domain -> scope=notifications
    client.eventBus.emit('BADGE_SYNC', { domains: ['notifications'] });
    jest.advanceTimersByTime(350);
    await Promise.resolve();
    expect(badgesApi.fetchHomeBadges).toHaveBeenLastCalledWith('notifications', expect.anything());

    // mixed or non-notification domains -> scope=all
    client.eventBus.emit('BADGE_SYNC', { domains: ['notifications', 'course_orders'] });
    jest.advanceTimersByTime(350);
    await Promise.resolve();
    expect(badgesApi.fetchHomeBadges).toHaveBeenLastCalledWith('all', expect.anything());
  });

  it('invokes onRoleInvalidated callback and refreshes all on ROLE_CONTEXT_INVALIDATED', async () => {
    (badgesApi.fetchHomeBadges as jest.Mock).mockResolvedValue(
      makeHomeBadges({ notificationBell: { unreadTotal: 2 } })
    );
    const onRoleInvalidated = jest.fn().mockResolvedValue(undefined);

    const store = useBadgeStore();
    store.initRealtimeBadges(onRoleInvalidated);

    const client = mockClientInstances[0];
    client.eventBus.emit('ROLE_CONTEXT_INVALIDATED', {});

    // flush async microtasks
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(onRoleInvalidated).toHaveBeenCalledTimes(1);
    expect(badgesApi.fetchHomeBadges).toHaveBeenCalledWith('all', expect.anything());
    expect(store.unreadCount).toBe(2);
  });

  it('syncs badge state across tabs via BroadcastChannel("dream_badge_sync")', async () => {
    const dto = makeHomeBadges({ notificationBell: { unreadTotal: 5 } });
    (badgesApi.fetchHomeBadges as jest.Mock).mockResolvedValue(dto);

    const store = useBadgeStore();
    store.initRealtimeBadges();

    expect(mockChannels).toHaveLength(1);
    const ch = mockChannels[0];
    expect(ch.name).toBe('dream_badge_sync');

    await store.refresh('all');
    expect(ch.postMessage).toHaveBeenCalledWith({
      type: 'BADGE_STATE_SYNC',
      scope: 'all',
      dto,
    });

    // Simulate incoming sync from another tab
    const incomingDto = makeHomeBadges({ notificationBell: { unreadTotal: 11 } });
    ch.onmessage?.({
      data: { type: 'BADGE_STATE_SYNC', scope: 'all', dto: incomingDto },
    } as MessageEvent);

    expect(store.unreadCount).toBe(11);
  });

  it('destroys NotificationClient, closes BroadcastChannel, clears last-event-id keys, and resets state', async () => {
    mockStorage['sse-last-event-id'] = 'evt-1';
    mockStorage['topeetop-notification-last-id'] = 'evt-1';
    (badgesApi.fetchHomeBadges as jest.Mock).mockResolvedValue(
      makeHomeBadges({ notificationBell: { unreadTotal: 4 } })
    );

    const store = useBadgeStore();
    store.initRealtimeBadges();
    await store.refresh('all');
    expect(store.unreadCount).toBe(4);

    const client = mockClientInstances[0];
    const ch = mockChannels[0];

    store.destroyRealtimeBadges();

    expect(client.destroy).toHaveBeenCalledTimes(1);
    expect(ch.close).toHaveBeenCalledTimes(1);
    expect(mockStorage['sse-last-event-id']).toBeUndefined();
    expect(mockStorage['topeetop-notification-last-id']).toBeUndefined();
    expect(store.unreadCount).toBe(0);
    expect(store.opsBadges).toBeNull();
    expect(store.serverTime).toBeNull();
  });

  it('only shows connectionWarning when offline AND reconnect fails repeatedly (>= 2)', () => {
    const store = useBadgeStore();
    store.initRealtimeBadges();
    const client = mockClientInstances[0];
    const onDisconnected = client.options.onDisconnected as () => void;
    const onStateChange = client.options.onStateChange as (n: string, o: string) => void;

    // Online: even multiple disconnects should not flash warning
    onDisconnected();
    onDisconnected();
    expect(store.connectionWarning).toBe(false);

    // Offline: first disconnect (< 2) -> false, second+ -> true
    store.destroyRealtimeBadges();
    mockClientInstances.length = 0;
    Object.defineProperty(global, 'navigator', {
      value: { onLine: false },
      writable: true,
      configurable: true,
    });

    store.initRealtimeBadges();
    const client2 = mockClientInstances[0];
    const onDisconnected2 = client2.options.onDisconnected as () => void;
    const onStateChange2 = client2.options.onStateChange as (n: string, o: string) => void;

    onDisconnected2();
    expect(store.connectionWarning).toBe(false);
    onDisconnected2();
    expect(store.connectionWarning).toBe(true);

    onStateChange2('OPEN', 'RECONNECTING');
    expect(store.connectionWarning).toBe(false);
    void onStateChange;
  });

  it('triggers destroyRealtimeBadges on authStore.logout()', async () => {
    mockStorage['sse-last-event-id'] = 'evt-2';
    mockStorage['topeetop-notification-last-id'] = 'evt-2';

    const badgeStore = useBadgeStore();
    badgeStore.initRealtimeBadges();
    const client = mockClientInstances[0];

    const authStore = useAuthStore();
    await authStore.logout();

    expect(client.destroy).toHaveBeenCalledTimes(1);
    expect(mockStorage['sse-last-event-id']).toBeUndefined();
    expect(mockStorage['topeetop-notification-last-id']).toBeUndefined();
  });
});
