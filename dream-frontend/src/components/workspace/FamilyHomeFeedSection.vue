<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <section class="space-y-3" data-testid="family-home-feed">
    <!-- Header Row + Adaptive Child Switcher -->
    <div class="flex items-center justify-between gap-2 px-0.5">
      <h3 class="text-[14px] font-bold text-slate-900 shrink-0">
        {{ t('workspaceShell.familyFeedTitle') }}
      </h3>

      <!-- 1 child: static label -->
      <span
        v-if="profileStore.profiles.length === 1"
        data-testid="child-switcher-single"
        class="truncate rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[12px] font-semibold text-slate-700"
      >
        {{ profileStore.profiles[0].nickname }}
      </span>

      <!-- 2 children: compact DreamFilterPills -->
      <DreamFilterPills
        v-else-if="profileStore.profiles.length === 2"
        data-testid="child-switcher-pills"
        :model-value="selectedStudentId"
        :options="studentFilterOptions"
        size="sm"
        @update:model-value="handleSelectStudent"
      />

      <!-- 3-10 children: pill button opening grid selector sheet -->
      <button
        v-else-if="profileStore.profiles.length >= 3"
        type="button"
        data-testid="child-switcher-sheet-trigger"
        class="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[12px] font-semibold text-indigo-700 transition active:scale-95"
        @click="childSelectorSheetVisible = true"
      >
        <span class="max-w-[140px] truncate">{{ activeChildSelectorLabel }}</span>
        <span aria-hidden="true">▾</span>
      </button>
    </div>

    <!-- 0 Children: Neutral Empty Guide Card -->
    <DreamCard
      v-if="profileStore.profiles.length === 0"
      variant="neutral"
      padding="p-4"
      class="rounded-2xl shadow-none"
      data-testid="family-empty-child-card"
    >
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <span
            class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600"
          >
            <t-icon name="user" size="18px" />
          </span>
          <p class="text-[12px] font-medium text-slate-700">
            {{ t('workspaceShell.feed.noChildrenGuide') }}
          </p>
        </div>
        <DreamButton
          variant="compact-pill"
          tone="indigo"
          class="shrink-0"
          @click="router.push('/profile')"
        >
          {{ t('workspaceShell.feed.addChildAction') }}
        </DreamButton>
      </div>
    </DreamCard>

    <!-- 5 Feed Cards in Strict Order: 通知 -> 课程 -> 提醒 -> 资产 -> 课件 -->
    <div v-else class="space-y-3">
      <!-- 1. Notification Card -->
      <DreamCard
        v-if="activeNoticeCard"
        variant="rose"
        padding="p-3.5"
        class="h-[120px] rounded-2xl shadow-none overflow-hidden"
        data-testid="parent-notification-card"
      >
        <div class="flex h-full items-center gap-3">
          <span
            class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-rose-200 bg-white text-rose-600"
          >
            <t-icon name="notification" size="18px" />
          </span>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-rose-600" />
                <span class="text-[12px] font-bold text-rose-700 shrink-0">
                  {{ t('workspaceShell.feed.labelNotice') }}
                </span>
                <span class="truncate text-[13px] font-bold text-rose-950">
                  {{ locale === 'en-US' ? activeNoticeCard.titleEn : activeNoticeCard.titleZh }}
                </span>
              </div>
              <DreamButton
                variant="compact-pill"
                tone="rose"
                class="shrink-0"
                @click="router.push('/notifications')"
              >
                {{ t('workspaceShell.feed.viewNotificationAction') }}
              </DreamButton>
            </div>
            <p class="truncate text-[12px] text-rose-800">
              {{ locale === 'en-US' ? activeNoticeCard.summaryEn : activeNoticeCard.summaryZh }}
            </p>
            <p
              v-if="activeNoticeCard.urgentCount > 1"
              class="text-[12px] font-semibold text-rose-700"
            >
              {{ t('workspaceShell.feed.moreUrgentCount', { count: activeNoticeCard.urgentCount - 1 }) }}
            </p>
          </div>
        </div>
      </DreamCard>

      <!-- 2. Course Card -->
      <DreamCard
        variant="neutral"
        padding="p-3.5"
        class="h-[120px] rounded-2xl shadow-none overflow-hidden"
        data-testid="parent-course-card"
      >
        <div v-if="feed?.courseCard" class="flex h-full items-center gap-3">
          <span
            class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-600"
          >
            <t-icon name="calendar" size="18px" />
          </span>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-indigo-600" />
                <span class="text-[12px] font-bold text-indigo-700 shrink-0">
                  {{ t('workspaceShell.feed.labelCourse') }}
                </span>
                <span class="truncate text-[13px] font-bold text-slate-900">
                  {{ feed.courseCard.studentNickname }}
                </span>
                <span class="rounded bg-indigo-50 px-1.5 py-0.5 text-[12px] font-semibold text-indigo-700 shrink-0">
                  {{
                    feed.courseCard.kind === '1v1'
                      ? t('workspaceShell.lessonKind1v1')
                      : t('workspaceShell.lessonKindGroup')
                  }}
                </span>
              </div>
              <span class="text-[12px] font-semibold text-slate-700 shrink-0">
                {{ feed.courseCard.lessonDate }} {{ feed.courseCard.startTime }}
              </span>
            </div>

            <div class="flex items-center justify-between gap-2 text-[12px] text-slate-600">
              <span class="truncate">
                {{ t('workspaceShell.teacherLabel', { name: feed.courseCard.teacherDisplayName }) }}
                <template v-if="feed.courseCard.otherChildrenCount">
                  · {{ t('workspaceShell.feed.otherChildrenCount', { count: feed.courseCard.otherChildrenCount }) }}
                </template>
              </span>
              <span v-if="feed.courseCard.countdownSeconds > 0" class="shrink-0 font-semibold text-indigo-600">
                {{ formatCountdown(feed.courseCard.countdownSeconds) }}
              </span>
            </div>

            <div class="flex items-center justify-end gap-1.5 pt-0.5">
              <DreamButton
                v-if="
                  feed.courseCard.accountHasPaidOrder &&
                  feed.courseCard.teacherClassinQrKey &&
                  feed.courseCard.teacherId
                "
                variant="compact-pill"
                tone="indigo"
                data-testid="classin-qr-entry"
                @click="openClassinSheet"
              >
                {{ t('workspaceShell.feed.classinQrAction') }}
              </DreamButton>
              <p
                v-else-if="!feed.courseCard.accountHasPaidOrder"
                data-testid="classin-paid-guidance-inline"
                class="max-w-[170px] truncate text-right text-[11px] font-medium leading-tight text-amber-700"
                :title="t('workspaceShell.feed.classinPaidOrderHint')"
              >
                {{ t('workspaceShell.feed.classinPaidOrderHint') }}
              </p>
              <p
                v-else-if="!feed.courseCard.teacherClassinQrKey || !feed.courseCard.teacherId"
                data-testid="classin-unavailable-inline"
                class="max-w-[170px] truncate text-right text-[11px] font-medium leading-tight text-slate-500"
                :title="t('workspaceShell.feed.classinQrUnavailable')"
              >
                {{ t('workspaceShell.feed.classinQrUnavailable') }}
              </p>
              <DreamButton
                v-if="feed.courseCard.canLeave"
                variant="compact-pill"
                tone="amber"
                @click="router.push('/parent/schedule')"
              >
                {{ t('workspaceShell.parent.leaveAction') }}
              </DreamButton>
              <DreamButton
                v-if="feed.courseCard.canReschedule"
                variant="compact-pill"
                tone="indigo"
                @click="router.push('/parent/schedule')"
              >
                {{ t('workspaceShell.parent.rescheduleAction') }}
              </DreamButton>
              <DreamButton
                v-if="!feed.courseCard.canLeave || !feed.courseCard.canReschedule"
                variant="compact-pill"
                tone="amber"
                @click="openMonitorContact(feed.courseCard.monitorProfileId, feed.courseCard.monitorWechatQrKey, null)"
              >
                {{ t('m3b.drawer.monitorContact') }}
              </DreamButton>
            </div>
          </div>
        </div>

        <!-- Empty Course Card (3-state CTA) -->
        <div v-else class="flex h-full items-center gap-3">
          <span
            class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500"
          >
            <t-icon name="calendar" size="18px" />
          </span>
          <div class="min-w-0 flex-1 space-y-1.5">
            <div class="flex items-center gap-1.5">
              <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-slate-400" />
              <span class="text-[12px] font-bold text-slate-600">
                {{ t('workspaceShell.feed.labelCourse') }}
              </span>
              <span class="truncate text-[13px] font-bold text-slate-800">
                {{ t('workspaceShell.feed.noUpcomingCourse') }}
              </span>
            </div>
            <div class="flex items-center justify-end gap-1.5">
              <DreamButton
                variant="compact-pill"
                tone="indigo"
                @click="gateStore.requestBrowseNavigation(router, '/parent/teachers')"
              >
                {{ t('workspaceShell.feed.bookNowAction') }}
              </DreamButton>
              <DreamButton
                v-if="feed?.emptyCourseMonitorContact?.monitorProfileId"
                variant="compact-pill"
                tone="amber"
                @click="
                  openMonitorContact(
                    feed.emptyCourseMonitorContact.monitorProfileId,
                    feed.emptyCourseMonitorContact.monitorWechatQrKey,
                    feed.emptyCourseMonitorContact.monitorDisplayName
                  )
                "
              >
                {{ t('workspaceShell.feed.contactMonitorScheduleAction') }}
              </DreamButton>
              <DreamButton
                v-if="(feed?.assetCard.totalAvailableCount ?? 0) <= 0"
                variant="compact-pill"
                tone="neutral"
                @click="router.push('/parent/orders')"
              >
                {{ t('workspaceShell.feed.goOrderAction') }}
              </DreamButton>
            </div>
          </div>
        </div>
      </DreamCard>

      <!-- 3. Reminder Card -->
      <DreamCard
        v-if="feed?.reminderCard"
        variant="amber"
        padding="p-3.5"
        class="h-[120px] rounded-2xl shadow-none overflow-hidden"
        data-testid="parent-reminder-card"
      >
        <div class="flex h-full items-center gap-3">
          <span
            class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber-200 bg-white text-amber-700"
          >
            <t-icon name="error-circle" size="18px" />
          </span>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-amber-600" />
              <span class="text-[12px] font-bold text-amber-800 shrink-0">
                {{ t('workspaceShell.feed.labelReminder') }}
              </span>
              <span class="truncate text-[13px] font-bold text-amber-950">
                {{
                  t('workspaceShell.parent.lowBalanceTitle', {
                    name: feed.reminderCard.studentNickname,
                    count: feed.reminderCard.remainingCount,
                  })
                }}
              </span>
            </div>
            <p class="truncate text-[12px] text-amber-900">
              <template v-if="feed.reminderCard.packageSummary">
                {{ feed.reminderCard.packageSummary }}
              </template>
              <template v-if="feed.reminderCard.otherChildrenCount">
                · {{ t('workspaceShell.feed.otherChildrenCount', { count: feed.reminderCard.otherChildrenCount }) }}
              </template>
            </p>
            <div class="flex items-center justify-end gap-1.5 pt-0.5">
              <DreamButton
                v-if="feed.reminderCard.monitorProfileId && feed.reminderCard.monitorWechatQrKey"
                variant="compact-pill"
                tone="neutral"
                @click="
                  openMonitorContact(
                    feed.reminderCard.monitorProfileId ?? null,
                    feed.reminderCard.monitorWechatQrKey,
                    null
                  )
                "
              >
                {{ t('workspaceShell.parent.contactMonitor') }}
              </DreamButton>
              <DreamButton
                variant="compact-pill"
                tone="amber"
                @click="router.push('/parent/orders')"
              >
                {{ t('workspaceShell.feed.renewNowAction') }}
              </DreamButton>
            </div>
          </div>
        </div>
      </DreamCard>

      <!-- 4. Asset Card (Always Shown, Lesson Unit) -->
      <DreamCard
        variant="neutral"
        padding="p-3.5"
        class="h-[120px] rounded-2xl shadow-none overflow-hidden"
        data-testid="parent-asset-card"
      >
        <div class="flex h-full items-center gap-3">
          <span
            class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700"
          >
            <t-icon name="wallet" size="18px" />
          </span>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-emerald-600" />
                <span class="text-[12px] font-bold text-emerald-700 shrink-0">
                  {{ t('workspaceShell.feed.labelAsset') }}
                </span>
                <span class="truncate text-[13px] font-bold text-slate-900">
                  {{ t('workspaceShell.parent.assetsTitle') }}
                </span>
              </div>
              <DreamButton
                variant="compact-pill"
                tone="indigo"
                class="shrink-0"
                @click="router.push('/parent/assets')"
              >
                {{ t('workspaceShell.feed.viewBillsAction') }}
              </DreamButton>
            </div>
            <div class="flex items-baseline gap-1.5">
              <span class="text-[18px] font-bold text-slate-900">
                {{ feed?.assetCard.totalAvailableCount ?? 0 }}
              </span>
              <span class="text-[12px] font-medium text-slate-600">
                {{ t('workspaceShell.lessonUnit') }}
              </span>
            </div>
            <div v-if="feed?.assetCard.tierBreakdown.length" class="truncate text-[12px] text-slate-600">
              {{
                feed.assetCard.tierBreakdown
                  .map((tier) => `${formatPriceTierIconOnly(tier.priceTierPoints)} × ${tier.count}`)
                  .join(' · ')
              }}
            </div>
          </div>
        </div>
      </DreamCard>

      <!-- 5. Courseware Card -->
      <DreamCard
        variant="neutral"
        padding="p-3.5"
        class="h-[120px] rounded-2xl shadow-none overflow-hidden"
        data-testid="parent-courseware-card"
      >
        <div class="flex h-full items-center gap-3">
          <span
            class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700"
          >
            <t-icon name="book-open" size="18px" />
          </span>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="h-[7px] w-[7px] shrink-0 rounded-full bg-slate-500" />
                <span class="text-[12px] font-bold text-slate-600 shrink-0">
                  {{ t('workspaceShell.feed.labelCourseware') }}
                </span>
                <span class="truncate text-[13px] font-bold text-slate-900">
                  {{ feed?.coursewareCard?.primaryTitle || t('workspaceShell.parent.coursewareTitle') }}
                </span>
                <span
                  v-if="feed?.coursewareCard?.isGroupReadOnly"
                  class="rounded bg-slate-100 px-1.5 py-0.5 text-[12px] font-bold text-slate-600 shrink-0"
                >
                  {{ t('workspaceShell.feed.groupReadOnlyBadge') }}
                </span>
              </div>
              <DreamButton
                v-if="feed?.coursewareCard"
                variant="compact-pill"
                tone="indigo"
                class="shrink-0"
                @click="coursewareSheetVisible = true"
              >
                {{ t('workspaceShell.feed.viewCoursewareAction') }}
              </DreamButton>
            </div>
            <p class="truncate text-[12px] text-slate-600">
              {{
                feed?.coursewareCard
                  ? truncatePreview(feed.coursewareCard.summaryPreview, 40)
                  : t('workspaceShell.parent.noCourseware')
              }}
            </p>
          </div>
        </div>
      </DreamCard>
    </div>

    <!-- 3-10 Children Grid Selector Sheet -->
    <DreamBottomSheet
      v-model:visible="childSelectorSheetVisible"
      :title="t('workspaceShell.feed.selectChildTitle')"
    >
      <div class="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          :class="[
            'rounded-xl border px-3 py-2.5 text-left text-[13px] font-semibold transition',
            selectedStudentId === 'ALL'
              ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="selectChildFromSheet('ALL')"
        >
          {{ t('workspaceShell.parent.allChildren') }} ({{ profileStore.profiles.length }})
        </button>
        <button
          v-for="child in profileStore.profiles"
          :key="child.id"
          type="button"
          :class="[
            'truncate rounded-xl border px-3 py-2.5 text-left text-[13px] font-semibold transition',
            selectedStudentId === child.id
              ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-white text-slate-700',
          ]"
          @click="selectChildFromSheet(child.id)"
        >
          {{ child.nickname }}
        </button>
      </div>
    </DreamBottomSheet>

    <!-- ClassIn QR Lightbox Sheet -->
    <DreamBottomSheet
      v-model:visible="classinSheetVisible"
      :title="t('workspaceShell.feed.classinQrTitle')"
      :subtitle="feed?.courseCard?.teacherDisplayName"
    >
      <div class="space-y-3">
        <div
          v-if="!feed?.courseCard?.accountHasPaidOrder"
          data-testid="classin-paid-guidance"
          class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-4 text-center text-[13px] font-medium text-amber-900"
        >
          {{ t('workspaceShell.feed.classinPaidOrderHint') }}
        </div>
        <div
          v-else-if="!feed?.courseCard?.teacherClassinQrKey || !feed?.courseCard?.teacherId"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-4 text-center text-[13px] font-medium text-slate-600"
        >
          {{ t('workspaceShell.feed.classinQrUnavailable') }}
        </div>
        <div
          v-else-if="classinLoading"
          class="py-6 text-center text-[13px] font-medium text-slate-600"
        >
          {{ t('common.loading') }}
        </div>
        <div
          v-else-if="classinError"
          role="alert"
          class="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-center text-[13px] font-medium text-rose-700"
        >
          <p>{{ classinError }}</p>
          <DreamButton variant="secondary" size="sm" @click="loadClassinQr">
            {{ t('common.retry') }}
          </DreamButton>
        </div>
        <div v-else-if="classinQrUrl" class="flex justify-center">
          <img
            :src="classinQrUrl"
            :alt="t('workspaceShell.feed.classinQrTitle')"
            data-testid="classin-qr-image"
            class="w-full max-w-[280px] rounded-xl border border-slate-200 bg-white object-contain"
          />
        </div>
      </div>
    </DreamBottomSheet>

    <!-- In-Place Read-Only Courseware Detail Sheet -->
    <DreamBottomSheet
      v-model:visible="coursewareSheetVisible"
      :title="t('workspaceShell.parent.coursewareTitle')"
    >
      <div class="space-y-3" data-testid="courseware-readonly-sheet">
        <template v-if="coursewareItems.length">
          <div
            v-for="item in coursewareItems"
            :key="item.coursewareId + (item.studentNickname || '')"
            class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="truncate text-[14px] font-bold text-slate-900">
                  {{ item.title }}
                </span>
                <span
                  v-if="item.levelLabel"
                  class="rounded bg-indigo-50 px-1.5 py-0.5 text-[12px] font-semibold text-indigo-700 shrink-0"
                >
                  {{ item.levelLabel }}
                </span>
              </div>
              <span
                v-if="item.isGroupReadOnly"
                class="rounded bg-slate-200 px-1.5 py-0.5 text-[12px] font-bold text-slate-700 shrink-0"
              >
                {{ t('workspaceShell.feed.groupReadOnlyBadge') }}
              </span>
            </div>
            <p v-if="item.studentNickname" class="text-[12px] font-medium text-slate-600">
              {{ item.studentNickname }}
            </p>
            <p class="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-800">
              {{ item.processNote || t('workspaceShell.parent.noCourseware') }}
            </p>
          </div>
        </template>
        <div
          v-else-if="feed?.coursewareCard"
          class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-[14px] font-bold text-slate-900">
              {{ feed.coursewareCard.primaryTitle }}
            </span>
            <span
              v-if="feed.coursewareCard.isGroupReadOnly"
              class="rounded bg-slate-200 px-1.5 py-0.5 text-[12px] font-bold text-slate-700 shrink-0"
            >
              {{ t('workspaceShell.feed.groupReadOnlyBadge') }}
            </span>
          </div>
          <p class="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-800">
            {{ feed.coursewareCard.summaryPreview }}
          </p>
        </div>
      </div>
    </DreamBottomSheet>

    <!-- Monitor Contact Sheet -->
    <MonitorContactSheet
      v-model:visible="contactSheet.visible"
      :monitor-profile-id="contactSheet.monitorProfileId"
      :qr-key="contactSheet.qrKey"
      :monitor-name="contactSheet.monitorName"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useBadgeStore } from '../../stores/badge';
import { useProfileStore } from '../../stores/profile';
import { useParentBrowseGateStore } from '../../stores/parentBrowseGate';
import { getPrivateReadUrl } from '../../api/file';
import {
  fetchParentHomeFeed,
  type ParentHomeFeedCoursewareItemDto,
  type ParentHomeFeedDto,
} from '../../api/workspace';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFilterPills,
  type DreamFilterOption,
} from '../ui';
import MonitorContactSheet from './MonitorContactSheet.vue';
import { resolveParentNotificationCard } from './workspaceNav';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';

const { t, locale } = useI18n();
const router = useRouter();
const badgeStore = useBadgeStore();
const profileStore = useProfileStore();
const gateStore = useParentBrowseGateStore();

const selectedStudentId = ref<string>('ALL');
const feed = ref<ParentHomeFeedDto | null>(null);
const childSelectorSheetVisible = ref(false);
const coursewareSheetVisible = ref(false);

const classinSheetVisible = ref(false);
const classinLoading = ref(false);
const classinError = ref('');
const classinQrUrl = ref('');

const contactSheet = ref<{
  visible: boolean;
  monitorProfileId: string | null;
  qrKey: string | null;
  monitorName: string | null;
}>({
  visible: false,
  monitorProfileId: null,
  qrKey: null,
  monitorName: null,
});

const studentFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('workspaceShell.parent.allChildren') },
  ...profileStore.profiles.map((p) => ({
    value: p.id,
    label: p.nickname,
  })),
]);

const activeChildSelectorLabel = computed(() => {
  if (selectedStudentId.value === 'ALL') {
    return `${t('workspaceShell.parent.allChildren')} (${profileStore.profiles.length})`;
  }
  return (
    profileStore.profiles.find((p) => p.id === selectedStudentId.value)?.nickname ??
    t('workspaceShell.parent.allChildren')
  );
});

const activeNoticeCard = computed(() =>
  resolveParentNotificationCard(
    feed.value?.notificationCard ?? null,
    badgeStore.parentUrgentCard,
    selectedStudentId.value === 'ALL' ? null : selectedStudentId.value
  )
);

const coursewareItems = computed<ParentHomeFeedCoursewareItemDto[]>(
  () => feed.value?.coursewareCard?.items ?? []
);

function truncatePreview(text: string, maxLen: number): string {
  if (!text) return '';
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

function formatCountdown(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hours > 0) {
    return t('workspaceShell.countdownHoursMins', { hours, mins });
  }
  return t('workspaceShell.countdownMins', { mins });
}

async function loadFeed(): Promise<void> {
  if (profileStore.profiles.length === 0) {
    feed.value = null;
    return;
  }
  try {
    const studentProfileId = selectedStudentId.value === 'ALL' ? undefined : selectedStudentId.value;
    feed.value = await fetchParentHomeFeed(studentProfileId ? { studentProfileId } : undefined);
  } catch {
    // Keep previous feed on transient errors
  }
}

function handleSelectStudent(value: string): void {
  selectedStudentId.value = value;
  if (value !== 'ALL') {
    profileStore.selectProfile(value);
  }
  void loadFeed();
}

function selectChildFromSheet(value: string): void {
  childSelectorSheetVisible.value = false;
  handleSelectStudent(value);
}

function openMonitorContact(
  monitorProfileId: string | null,
  qrKey: string | null,
  monitorName: string | null
): void {
  contactSheet.value = {
    visible: true,
    monitorProfileId,
    qrKey,
    monitorName,
  };
}

async function loadClassinQr(): Promise<void> {
  const card = feed.value?.courseCard;
  if (!card?.accountHasPaidOrder || !card.teacherClassinQrKey || !card.teacherId) {
    return;
  }
  classinLoading.value = true;
  classinError.value = '';
  classinQrUrl.value = '';
  try {
    const res = await getPrivateReadUrl({
      resourceType: 'teacher_classin_qr',
      resourceId: card.teacherId,
      key: card.teacherClassinQrKey,
    });
    classinQrUrl.value = res.readUrl;
  } catch {
    classinError.value = t('common.loadFailed');
  } finally {
    classinLoading.value = false;
  }
}

function openClassinSheet(): void {
  const card = feed.value?.courseCard;
  if (!card?.accountHasPaidOrder || !card.teacherClassinQrKey || !card.teacherId) {
    return;
  }
  classinSheetVisible.value = true;
  void loadClassinQr();
}

onMounted(async () => {
  if (profileStore.profiles.length === 0) {
    await profileStore.fetchProfiles().catch(() => {});
  }
  await loadFeed();
});
</script>
