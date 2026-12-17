<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="min-h-full bg-white">
    <!-- Offline Read-Sync Warning Banner -->
    <div
      v-if="isOffline"
      data-testid="notifications-offline-banner"
      class="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[12px] font-semibold text-amber-900"
    >
      <t-icon name="wifi-off" size="16px" class="shrink-0 text-amber-600" />
      <span>{{ t('notificationsCenter.offlineBanner') }}</span>
    </div>

    <!-- Sticky Filter Bar -->
    <div class="sticky top-14 sm:top-16 z-20 border-b border-slate-200 bg-white/95 px-4 py-2 backdrop-blur">
      <div class="mx-auto flex max-w-[720px] items-center justify-between gap-2">
        <DreamFilterPills
          v-model="activeFilter"
          :options="filterOptions"
          size="md"
        />
        <button
          type="button"
          data-testid="mark-all-read-btn"
          :disabled="isOffline || unreadCount === 0 || markAllLoading"
          :title="markAllDisabledHint"
          class="shrink-0 rounded-full border border-slate-300 bg-white px-3 h-8 text-[12px] font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-500"
          @click="handleMarkAllClick"
        >
          {{ t('notificationsCenter.markAllRead') }}
        </button>
      </div>
    </div>

    <!-- Main List Container -->
    <main class="mx-auto w-full max-w-[720px] px-4 pt-3 pb-10">
      <!-- Loading Skeleton -->
      <div v-if="loading && items.length === 0" class="space-y-2.5 py-2">
        <div
          v-for="idx in 3"
          :key="idx"
          class="h-24 animate-pulse rounded-2xl border border-slate-200 bg-slate-50"
        />
      </div>

      <!-- Empty State -->
      <div
        v-else-if="items.length === 0"
        data-testid="notifications-empty"
        class="mt-2 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-12 text-center"
      >
        <div class="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-white text-slate-600">
          <t-icon name="mail" size="24px" />
        </div>
        <p class="mt-3 text-[14px] font-bold text-slate-700">
          {{
            activeFilter === 'UNREAD'
              ? t('notificationsCenter.emptyTitle')
              : t('notificationsCenter.emptyAllTitle')
          }}
        </p>
        <p class="mt-1 text-[12px] font-medium leading-relaxed text-slate-600">
          {{ t('notificationsCenter.emptyDesc') }}
        </p>
        <DreamButton
          v-if="activeFilter === 'UNREAD'"
          variant="secondary"
          class="mt-3"
          @click="activeFilter = 'ALL'"
        >
          {{ t('notificationsCenter.viewAll') }}
        </DreamButton>
      </div>

      <!-- Notification Cards -->
      <div v-else class="space-y-2 md:grid md:grid-cols-2 md:gap-2 md:space-y-0">
        <article
          v-for="item in items"
          :key="item.id"
          :data-testid="`notification-card-${item.id}`"
          :aria-expanded="isExpanded(item.id)"
          :class="[
            'w-full cursor-pointer rounded-2xl border p-3.5 transition active:scale-[0.995]',
            isExpanded(item.id) ? 'md:col-span-2' : '',
            cardSurfaceClass(item),
          ]"
          @click="toggleExpand(item)"
        >
          <div class="flex items-start gap-2.5">
            <!-- Accessible Semantic Marker (Dot + Shape) -->
            <span
              role="img"
              :aria-label="t(`notificationsCenter.surfaceLabels.${item.cardSurface}`)"
              class="mt-1 flex shrink-0 items-center gap-1"
            >
              <span
                :class="[
                  'h-[7px] w-[7px] shrink-0 rounded-full',
                  semanticDotClass(item),
                ]"
              />
              <t-icon
                v-if="item.cardSurface === 'URGENT_RED'"
                name="error-circle"
                size="12px"
                class="shrink-0 text-rose-600"
                aria-hidden="true"
              />
              <t-icon
                v-else-if="item.cardSurface === 'WARNING_YELLOW'"
                name="time"
                size="12px"
                class="shrink-0 text-amber-600"
                aria-hidden="true"
              />
            </span>

            <!-- Card Content -->
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="flex min-w-0 items-center gap-1.5">
                  <span class="inline-flex min-w-0 items-center truncate rounded-md bg-slate-100 px-1.5 py-0.5 text-[12px] font-bold text-slate-700">
                    [{{ t(`notificationsCenter.tags.${item.controlledTag}`) }}]
                  </span>
                  <span
                    v-if="showMultiViewBadge"
                    data-testid="notification-view-badge"
                    class="inline-flex shrink-0 items-center rounded-full border border-slate-300 bg-white px-1.5 py-0.5 text-[12px] font-semibold text-slate-600"
                  >
                    {{ t(`notificationsCenter.views.${item.businessView}`) }}
                  </span>
                </span>

                <span class="flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-slate-600">
                  <span
                    v-if="item.readStatus === 'UNREAD' && item.cardSurface === 'WARNING_YELLOW'"
                    class="shrink-0 rounded-full border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[12px] font-bold leading-none text-amber-900"
                  >
                    {{ t('notificationsCenter.todoChip') }}
                  </span>
                  <span>{{ formatRelativeTime(item.createdAt) }}</span>
                  <span
                    v-if="item.readStatus === 'UNREAD'"
                    :aria-label="t('notificationsCenter.unread')"
                    class="h-2 w-2 shrink-0 rounded-full bg-blue-500"
                  />
                  <t-icon
                    name="chevron-down"
                    size="14px"
                    :class="[
                      'text-slate-600 transition-transform duration-200',
                      isExpanded(item.id) ? 'rotate-180' : '',
                    ]"
                  />
                </span>
              </div>

              <!-- Title (primary language first) -->
              <h3 class="mt-1 truncate text-[16px] font-bold leading-snug text-slate-900">
                {{ primaryTitle(item) }}
              </h3>
              <p
                v-if="secondaryTitle(item)"
                class="mt-0.5 truncate text-[12px] font-medium leading-tight text-slate-600"
              >
                {{ secondaryTitle(item) }}
              </p>

              <!-- Collapsed Summary -->
              <p
                v-if="!isExpanded(item.id)"
                class="mt-1 truncate text-[12px] font-medium text-slate-600"
              >
                {{ primarySummary(item) }}
              </p>

              <!-- Expanded Accordion Body -->
              <div
                v-if="isExpanded(item.id)"
                class="mt-2 border-t border-slate-200/70 pt-2"
              >
                <template
                  v-for="(body, bodyIdx) in getParsedBodies(item)"
                  :key="bodyIdx"
                >
                  <div
                    v-if="bodyIdx > 0"
                    class="my-2 flex items-center gap-2"
                  >
                    <span class="h-px flex-1 bg-slate-200" />
                    <span class="whitespace-nowrap text-[12px] font-bold text-slate-600">
                      {{ item.primaryLanguage === 'en' ? '中文' : 'EN' }}
                    </span>
                    <span class="h-px flex-1 bg-slate-200" />
                  </div>
                  <div class="space-y-1.5">
                    <p
                      v-for="(spans, pIdx) in body.paragraphs"
                      :key="`p-${pIdx}`"
                      class="text-[14px] font-medium leading-relaxed text-slate-700"
                    >
                      <template v-for="(span, sIdx) in spans" :key="sIdx">
                        <strong v-if="span.bold" class="font-bold text-slate-900">{{ span.text }}</strong>
                        <template v-else>{{ span.text }}</template>
                      </template>
                    </p>
                    <ul
                      v-if="body.bullets.length > 0"
                      class="mt-2 space-y-1.5 pl-4 list-disc text-[13px] leading-relaxed text-slate-700"
                    >
                      <li
                        v-for="(spans, bIdx) in body.bullets"
                        :key="`b-${bIdx}`"
                      >
                        <template v-for="(span, sIdx) in spans" :key="sIdx">
                          <strong v-if="span.bold" class="font-bold text-slate-900">{{ span.text }}</strong>
                          <template v-else>{{ span.text }}</template>
                        </template>
                      </li>
                    </ul>
                  </div>
                </template>

                <p class="mt-2 text-[12px] font-medium text-slate-600">
                  {{ t('notificationsCenter.readonlyNote') }}
                </p>

                <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span
                      :class="[
                        'shrink-0 text-[12px] font-medium',
                        item.readStatus === 'UNREAD' && isOffline ? 'text-amber-800' : 'text-slate-600',
                      ]"
                    >
                      {{
                        item.readStatus === 'UNREAD'
                          ? isOffline
                            ? t('notificationsCenter.offlineReadDisabled')
                            : t('notificationsCenter.unread')
                          : t('notificationsCenter.read')
                      }}
                    </span>
                    <button
                      v-if="item.readStatus === 'UNREAD' && isOffline"
                      type="button"
                      disabled
                      data-testid="offline-mark-read-btn"
                      :title="t('notificationsCenter.offlineReadDisabled')"
                      class="shrink-0 cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-2 py-1 text-[12px] font-semibold text-slate-500"
                      @click.stop
                    >
                      {{ t('notificationsCenter.markRead') }}
                    </button>
                    <button
                      v-if="item.readStatus === 'READ' && !isOffline"
                      type="button"
                      data-testid="mark-unread-btn"
                      class="shrink-0 text-[12px] font-semibold text-indigo-600 transition hover:text-indigo-700 hover:underline"
                      @click.stop="handleMarkUnread(item)"
                    >
                      [ {{ t('notificationsCenter.markUnread') }} ]
                    </button>
                  </div>

                  <button
                    v-if="item.actionTargetRoute"
                    type="button"
                    data-testid="resolve-action-btn"
                    class="inline-flex items-center gap-0.5 text-[12px] font-semibold text-indigo-600 transition hover:text-indigo-700 hover:underline"
                    @click.stop="handleResolveAction(item)"
                  >
                    <span>{{ actionLabel(item) }} →</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </article>
      </div>

      <!-- Pagination & Retention Footer -->
      <footer class="pt-5 text-center space-y-1">
        <DreamButton
          v-if="items.length < total"
          variant="secondary"
          block
          :loading="loadingMore"
          class="mb-2"
          @click="loadMore"
        >
          {{ t('notificationsCenter.loadMoreWithRemaining', { count: remainingCount }) }}
        </DreamButton>
        <p class="text-[12px] font-medium text-slate-600">
          {{ t('notificationsCenter.totalCount', { count: total }) }}
        </p>
        <p class="text-[12px] font-medium text-slate-600">
          {{ t('notificationsCenter.retentionFooter') }}
        </p>
        <p class="text-[12px] font-medium text-slate-600">
          {{ t('notificationsCenter.auditFooter') }}
        </p>
      </footer>
    </main>

    <!-- Urgent-Red Secondary Confirmation Modal -->
    <DreamModal
      :visible="confirmModalVisible"
      :title="t('notificationsCenter.confirmAllTitle')"
      :error-message="confirmModalError"
      @update:visible="confirmModalVisible = $event"
    >
      <div class="space-y-2">
        <p class="text-[14px] font-medium leading-relaxed text-slate-700">
          {{ t('notificationsCenter.confirmAllUrgentPrefix') }}<strong class="font-bold text-rose-700">{{ t('notificationsCenter.confirmAllUrgentHighlight', { urgent: confirmUrgentCount }) }}</strong>{{ t('notificationsCenter.confirmAllUrgentSuffix') }}
        </p>
        <p class="text-[12px] font-medium leading-relaxed text-slate-600">
          {{ t('notificationsCenter.confirmAllSummary', { unread: unreadCount }) }}
        </p>
      </div>
      <template #footer>
        <DreamButton
          variant="secondary"
          @click="confirmModalVisible = false"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          :loading="markAllLoading"
          @click="executeMarkAllRead(true)"
        >
          {{ t('notificationsCenter.confirmAllBtn') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon, Toast } from 'tdesign-mobile-vue';
import {
  DreamButton,
  DreamFilterPills,
  DreamModal,
  type DreamFilterOption,
} from '../../components/ui';
import {
  fetchNotificationsInbox,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  resolveNotificationAction,
  type NotificationFilter,
  type NotificationInboxItemDto,
} from '../../api/notifications';
import {
  extractApiErrorCode,
  extractUrgentRedCountFromError,
  resolveApiErrorMessage,
} from '../../utils/apiError';
import {
  parseNotificationBody,
  type ParsedNotificationBody,
} from '../../utils/parseNotificationBody';
import { useAuthStore } from '../../stores/auth';
import { useBadgeStore } from '../../stores/badge';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const badgeStore = useBadgeStore();

const activeFilter = ref<NotificationFilter>('ALL');
const items = ref<NotificationInboxItemDto[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 20;
const unreadCount = ref(0);
const urgentRedUnreadCount = ref(0);
const hasUnreadUrgentRed = ref(false);
const expandedIds = ref<Set<string>>(new Set());
const loading = ref(false);
const loadingMore = ref(false);
const markAllLoading = ref(false);
const confirmModalVisible = ref(false);
const confirmUrgentCount = ref(0);
const confirmModalError = ref('');
const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);

const autoReadTimers = new Map<string, ReturnType<typeof setTimeout>>();

const showMultiViewBadge = computed(() => authStore.effectiveRoles.length > 1);
const remainingCount = computed(() => Math.max(0, total.value - items.value.length));

const filterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('notificationsCenter.filterAll') },
  {
    value: 'UNREAD',
    label: t('notificationsCenter.filterUnread', { count: unreadCount.value }),
  },
]);

const markAllDisabledHint = computed(() => {
  if (isOffline.value) return t('notificationsCenter.offlineReadDisabled');
  if (unreadCount.value === 0) return t('notificationsCenter.noUnreadToast');
  return '';
});

function handleOnline() {
  isOffline.value = false;
}

function handleOffline() {
  isOffline.value = true;
  confirmModalVisible.value = false;
}

function isExpanded(id: string): boolean {
  return expandedIds.value.has(id);
}

function cardSurfaceClass(item: NotificationInboxItemDto): string {
  const unread = item.readStatus === 'UNREAD';
  if (unread && item.cardSurface === 'URGENT_RED') {
    return 'border-rose-200 border-l-4 border-l-rose-600 bg-rose-50/80';
  }
  if (unread && item.cardSurface === 'WARNING_YELLOW') {
    return 'border-amber-300 bg-amber-50/50';
  }
  return 'border-slate-300 bg-slate-50/70';
}

function semanticDotClass(item: NotificationInboxItemDto): string {
  if (item.cardSurface === 'URGENT_RED') return 'bg-rose-600';
  if (item.cardSurface === 'WARNING_YELLOW') return 'bg-amber-500';
  return item.readStatus === 'UNREAD' ? 'bg-indigo-600' : 'bg-slate-500';
}

function primaryTitle(item: NotificationInboxItemDto): string {
  return item.primaryLanguage === 'en' ? item.titleEn : item.titleZh;
}

function secondaryTitle(item: NotificationInboxItemDto): string {
  if (item.primaryLanguage === 'en') {
    return item.titleZh && item.titleZh !== item.titleEn ? item.titleZh : '';
  }
  return '';
}

function primarySummary(item: NotificationInboxItemDto): string {
  return item.primaryLanguage === 'en' ? item.summaryEn : item.summaryZh;
}

function getParsedBodies(item: NotificationInboxItemDto): ParsedNotificationBody[] {
  const bodies: ParsedNotificationBody[] = [];
  if (item.orderedParagraphs[0]) {
    bodies.push(parseNotificationBody(item.orderedParagraphs[0]));
  }
  if (item.orderedParagraphs[1]) {
    bodies.push(parseNotificationBody(item.orderedParagraphs[1]));
  }
  return bodies;
}

function actionLabel(item: NotificationInboxItemDto): string {
  if (item.primaryLanguage === 'en') {
    return item.actionLabelEn || t('notificationsCenter.defaultAction');
  }
  return item.actionLabelZh || t('notificationsCenter.defaultAction');
}

function formatRelativeTime(isoDate: string): string {
  const diffMs = Math.max(0, Date.now() - new Date(isoDate).getTime());
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return t('notificationsCenter.time.justNow');
  if (minutes < 60) return t('notificationsCenter.time.minutesAgo', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('notificationsCenter.time.hoursAgo', { n: hours });
  if (hours < 48) return t('notificationsCenter.time.yesterday');
  const days = Math.floor(hours / 24);
  return t('notificationsCenter.time.daysAgo', { n: days });
}

async function loadInbox(resetPage = true): Promise<void> {
  if (resetPage) {
    page.value = 1;
    loading.value = true;
  } else {
    loadingMore.value = true;
  }

  try {
    const res = await fetchNotificationsInbox({
      filter: activeFilter.value,
      page: page.value,
      pageSize,
    });
    if (resetPage) {
      items.value = res.items;
    } else {
      const existingIds = new Set(items.value.map((i) => i.id));
      items.value = [...items.value, ...res.items.filter((i) => !existingIds.has(i.id))];
    }
    total.value = res.total;
    unreadCount.value = res.unreadCount;
    urgentRedUnreadCount.value = res.urgentRedUnreadCount;
    hasUnreadUrgentRed.value = res.hasUnreadUrgentRed;
  } catch (err: unknown) {
    const msg = resolveApiErrorMessage((err as { response?: { data?: unknown } })?.response?.data);
    Toast({ message: msg, theme: 'error' });
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

async function loadMore(): Promise<void> {
  page.value += 1;
  await loadInbox(false);
}

function toggleExpand(item: NotificationInboxItemDto): void {
  const next = new Set(expandedIds.value);
  if (next.has(item.id)) {
    next.delete(item.id);
    expandedIds.value = next;
    const pendingTimer = autoReadTimers.get(item.id);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      autoReadTimers.delete(item.id);
    }
    return;
  }

  next.add(item.id);
  expandedIds.value = next;

  if (item.readStatus === 'UNREAD' && !isOffline.value) {
    const timer = setTimeout(() => {
      autoReadTimers.delete(item.id);
      void performAutoMarkRead(item);
    }, 200);
    autoReadTimers.set(item.id, timer);
  }
}

async function performAutoMarkRead(item: NotificationInboxItemDto): Promise<void> {
  if (item.readStatus !== 'UNREAD' || isOffline.value) {
    return;
  }
  try {
    const updated = await markNotificationRead(item.id);
    const idx = items.value.findIndex((entry) => entry.id === item.id);
    if (idx >= 0) {
      items.value[idx] = updated;
    }
    unreadCount.value = Math.max(0, unreadCount.value - 1);
    if (item.cardSurface === 'URGENT_RED') {
      urgentRedUnreadCount.value = Math.max(0, urgentRedUnreadCount.value - 1);
      hasUnreadUrgentRed.value = urgentRedUnreadCount.value > 0;
    }
    Toast({ message: t('notificationsCenter.markedReadToast') });
    void badgeStore.refresh('notifications');
  } catch {
    // Silent fallback; user can still read expanded content
  }
}

async function handleMarkUnread(item: NotificationInboxItemDto): Promise<void> {
  if (isOffline.value) {
    Toast({ message: t('notificationsCenter.offlineReadDisabled'), theme: 'warning' });
    return;
  }
  try {
    const updated = await markNotificationUnread(item.id);
    const next = new Set(expandedIds.value);
    next.delete(item.id);
    expandedIds.value = next;
    const idx = items.value.findIndex((entry) => entry.id === item.id);
    if (idx >= 0) {
      items.value[idx] = updated;
    }
    unreadCount.value += 1;
    if (updated.cardSurface === 'URGENT_RED') {
      urgentRedUnreadCount.value += 1;
      hasUnreadUrgentRed.value = true;
    }
    Toast({ message: t('notificationsCenter.markedUnreadToast') });
    void badgeStore.refresh('notifications');
  } catch (err: unknown) {
    const msg = resolveApiErrorMessage((err as { response?: { data?: unknown } })?.response?.data);
    Toast({ message: msg, theme: 'error' });
  }
}

function handleMarkAllClick(): void {
  if (isOffline.value) {
    Toast({ message: t('notificationsCenter.offlineReadDisabled'), theme: 'warning' });
    return;
  }
  if (unreadCount.value === 0) {
    Toast({ message: t('notificationsCenter.noUnreadToast') });
    return;
  }
  confirmModalError.value = '';
  if (hasUnreadUrgentRed.value || urgentRedUnreadCount.value > 0) {
    confirmUrgentCount.value = urgentRedUnreadCount.value;
    confirmModalVisible.value = true;
    return;
  }
  void executeMarkAllRead(false);
}

async function executeMarkAllRead(confirmUrgentRed: boolean): Promise<void> {
  markAllLoading.value = true;
  confirmModalError.value = '';
  try {
    await markAllNotificationsRead(confirmUrgentRed);
    confirmModalVisible.value = false;
    expandedIds.value = new Set();
    Toast({ message: t('notificationsCenter.markedAllReadToast') });
    await loadInbox(true);
    void badgeStore.refresh('notifications');
  } catch (err: unknown) {
    const code = extractApiErrorCode(err);
    if (code === 'URGENT_RED_CONFIRM_REQUIRED' && !confirmUrgentRed) {
      confirmUrgentCount.value =
        extractUrgentRedCountFromError(err) ?? Math.max(1, urgentRedUnreadCount.value);
      confirmModalVisible.value = true;
      return;
    }
    const msg = resolveApiErrorMessage((err as { response?: { data?: unknown } })?.response?.data);
    if (confirmModalVisible.value) {
      confirmModalError.value = msg;
    } else {
      Toast({ message: msg, theme: 'error' });
    }
  } finally {
    markAllLoading.value = false;
  }
}

async function handleResolveAction(item: NotificationInboxItemDto): Promise<void> {
  try {
    const res = await resolveNotificationAction(item.id);
    if (!res.allowed) {
      Toast({ message: t('notificationsCenter.fallback.noPermission'), theme: 'warning' });
      return;
    }
    if ('fallbackRoute' in res) {
      Toast({ message: t('notificationsCenter.fallback.targetUpdated'), theme: 'warning' });
      void router.push(res.fallbackRoute);
      return;
    }
    void router.push(res.route);
  } catch (err: unknown) {
    const msg = resolveApiErrorMessage((err as { response?: { data?: unknown } })?.response?.data);
    Toast({ message: msg, theme: 'warning' });
  }
}

watch(activeFilter, () => {
  expandedIds.value = new Set();
  void loadInbox(true);
});

onMounted(() => {
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  void loadInbox(true);
});

onUnmounted(() => {
  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
  for (const timer of autoReadTimers.values()) {
    clearTimeout(timer);
  }
  autoReadTimers.clear();
});
</script>
