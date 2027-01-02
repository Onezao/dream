<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import {
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  type DreamFilterOption,
  type DreamSelectOption,
} from '../../components/ui';
import {
  buildTeacherFilterOptions,
  compareGroupClasses,
  formatClassCoursewareSummary,
  isTeacherInService,
} from '../../utils/classBoard';
import {
  getPublicTeachers,
  listAdminMonitors,
  listAdminTeachers,
  type MonitorProfileDto,
  type PublicTeacherCardDto,
  type TeacherProfileDto,
} from '../../api/staff';
import {
  listClasses,
  type GroupClassDto,
  type GroupClassStatus,
} from '../../api/classesCourseware';

const { t, locale } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const loading = ref(false);
const errorMessage = ref('');

const classes = ref<GroupClassDto[]>([]);
const searchKeyword = ref('');
const statusFilter = ref<'ALL' | GroupClassStatus>('ALL');
const monitorFilter = ref('');
const teacherFilter = ref('');

const isAdmin = computed(() => authStore.hasAnyRole(['admin']));
const rolePrefix = computed(() => (isAdmin.value ? 'admin' : 'monitor'));
const teacherOptionsSource = ref<Array<TeacherProfileDto | PublicTeacherCardDto>>([]);
const monitorOptionsSource = ref<MonitorProfileDto[]>([]);

const statusFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('classes.filterAll') },
  { value: 'ACTIVE', label: t('classes.filterActive') },
  { value: 'ARCHIVED', label: t('classes.filterArchived') },
  { value: 'DISSOLVED_EARLY', label: t('classes.filterDissolved') },
]);

const filteredClasses = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  return classes.value
    .filter((item) => {
      if (statusFilter.value !== 'ALL' && item.status !== statusFilter.value) {
        return false;
      }
      if (monitorFilter.value && item.monitorProfileId !== monitorFilter.value) {
        return false;
      }
      if (teacherFilter.value && item.teacherProfileId !== teacherFilter.value) {
        return false;
      }
      if (!kw) return true;
      const teacherName = resolveTeacherName(item.teacherProfileId).toLowerCase();
      const monitorName = resolveMonitorName(item.monitorProfileId).toLowerCase();
      return (
        item.name.toLowerCase().includes(kw) ||
        item.shortName.toLowerCase().includes(kw) ||
        teacherName.includes(kw) ||
        monitorName.includes(kw)
      );
    })
    .slice()
    .sort(compareGroupClasses);
});

const monitorFilterOptions = computed<DreamSelectOption[]>(() => [
  { value: '', label: t('classes.allMonitorsFilter') },
  ...monitorOptionsSource.value.map((m) => ({
    value: m.id,
    label: m.displayName,
    description: m.emailMasked || undefined,
  })),
]);

function isTeacherEligibleForFilter(teacherProfileId: string): boolean {
  const found = teacherOptionsSource.value.find((item) => item.id === teacherProfileId);
  return found ? isTeacherInService(found) : false;
}

const teacherFilterOptions = computed<DreamFilterOption[]>(() =>
  buildTeacherFilterOptions(
    classes.value,
    isAdmin.value ? monitorFilter.value : '',
    resolveTeacherName,
    t('classes.allTeachersFilter'),
    isTeacherEligibleForFilter
  )
);

watch([monitorFilter, teacherFilterOptions], () => {
  const values = teacherFilterOptions.value.map((option) => option.value);
  if (teacherFilter.value && !values.includes(teacherFilter.value)) {
    teacherFilter.value = '';
  }
});

function resolveTeacherName(teacherProfileId: string | null): string {
  if (!teacherProfileId) return t('classes.unassignedBadge');
  const found = teacherOptionsSource.value.find((tItem) => tItem.id === teacherProfileId);
  return found?.displayName || t('classes.teacherLabel');
}

function resolveMonitorName(monitorProfileId: string): string {
  if (authStore.dreamContext?.monitorProfile?.id === monitorProfileId) {
    return authStore.dreamContext.monitorProfile.displayName;
  }
  const found = monitorOptionsSource.value.find((m) => m.id === monitorProfileId);
  return found?.displayName || t('classes.currentMonitorFallback');
}

function statusBadgeClass(status: GroupClassStatus): string {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'ARCHIVED') return 'bg-slate-100 text-slate-600 border-slate-200';
  return 'bg-rose-50 text-rose-700 border-rose-200';
}

function statusLabel(status: GroupClassStatus): string {
  if (status === 'ACTIVE') return t('classes.statusActive');
  if (status === 'ARCHIVED') return t('classes.statusArchived');
  return t('classes.statusDissolved');
}

async function loadClasses(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    classes.value = await listClasses();
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

async function loadStaffOptions(): Promise<void> {
  try {
    teacherOptionsSource.value = isAdmin.value
      ? await listAdminTeachers()
      : await getPublicTeachers();
  } catch {
    try {
      teacherOptionsSource.value = await getPublicTeachers();
    } catch {
      teacherOptionsSource.value = [];
    }
  }
  if (isAdmin.value) {
    try {
      const list = await listAdminMonitors();
      monitorOptionsSource.value = list.filter((m) => m.status === 'ACTIVE');
    } catch {
      monitorOptionsSource.value = [];
    }
  } else {
    monitorOptionsSource.value = [];
  }
}

function openCreatePage(): void {
  void router.push(`/${rolePrefix.value}/classes/new`);
}

function openClassDetail(item: GroupClassDto): void {
  void router.push(`/${rolePrefix.value}/classes/${item.id}`);
}

function openEditPage(item: GroupClassDto): void {
  void router.push(`/${rolePrefix.value}/classes/${item.id}/edit`);
}

function openClassAvailability(item: GroupClassDto): void {
  if (!item.teacherProfileId) return;
  void router.push({
    path: '/scheduling/availability',
    query: {
      classId: item.id,
      focusTeacherId: item.teacherProfileId,
    },
  });
}

function openClassPurchase(item: GroupClassDto): void {
  void router.push({
    path: isAdmin.value ? '/admin/orders/new' : '/monitor/orders/new',
    query: {
      kind: 'GROUP',
      classId: item.id,
    },
  });
}

function classCoursewareSummary(item: GroupClassDto): string {
  return formatClassCoursewareSummary(item, locale.value);
}

function openClassWeekCalendar(item: GroupClassDto): void {
  void router.push({
    path: '/calendar',
    query: {
      classId: item.id,
    },
  });
}

onMounted(() => {
  void loadClasses();
  void loadStaffOptions();
});
</script>

<template>
  <div class="min-h-full bg-white">
    <div class="mx-auto max-w-4xl space-y-4 px-4 py-4">
      <!-- Header directly on bg-white -->
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-[18px] font-bold tracking-tight text-slate-900">
            {{ $t('classes.pageTitle') }}
          </h1>
          <p class="mt-0.5 text-[12px] font-medium text-slate-600">
            {{ $t('classes.pageSubtitle') }}
          </p>
        </div>
        <DreamButton variant="primary" data-testid="class-create-btn" @click="openCreatePage">
          {{ $t('classes.createBtn') }}
        </DreamButton>
      </div>

      <div
        v-if="errorMessage"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ errorMessage }}
      </div>

      <!-- Search + Filter Pills + Admin Owner Drawer Filter -->
      <div class="space-y-2.5">
        <DreamFormInput
          v-model="searchKeyword"
          clearable
          :placeholder="$t('classes.searchPlaceholder')"
        >
          <template #prefix>
            <t-icon name="search" size="16px" class="text-slate-500" />
          </template>
        </DreamFormInput>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <DreamFilterPills v-model="statusFilter" :options="statusFilterOptions" />

          <div v-if="isAdmin" class="flex flex-wrap items-center gap-1.5">
            <DreamDrawerSelect
              v-if="monitorOptionsSource.length > 0"
              v-model="monitorFilter"
              variant="pill"
              searchable
              allow-reset
              :placeholder="$t('classes.allMonitorsFilter')"
              :options="monitorFilterOptions"
            />
          </div>
        </div>

        <DreamFilterPills v-model="teacherFilter" :options="teacherFilterOptions" />
      </div>

      <div
        v-if="loading"
        class="rounded-2xl border border-slate-200 bg-slate-50/70 p-8 text-center text-[13px] font-medium text-slate-600"
      >
        {{ $t('common.loading') }}
      </div>

      <div
        v-else-if="filteredClasses.length === 0"
        class="rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center text-[13px] font-medium text-slate-600"
      >
        {{ $t('classes.empty') }}
      </div>

      <div v-else class="grid gap-3 md:grid-cols-2">
        <DreamCard
          v-for="item in filteredClasses"
          :key="item.id"
          :variant="item.status === 'ACTIVE' ? 'neutral' : 'archived'"
          class="flex cursor-pointer flex-col justify-between transition hover:border-indigo-300"
          :data-testid="`class-card-${item.id}`"
          @click="openClassDetail(item)"
        >
          <div class="space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="rounded-md bg-white px-2 py-0.5 text-[12px] font-bold text-slate-700 border border-slate-200">
                    {{ item.shortName }}
                  </span>
                  <h2 class="truncate text-[16px] font-bold text-slate-900">{{ item.name }}</h2>
                </div>
                <p class="mt-1.5 text-[12px] font-medium text-slate-600">
                  {{ $t('classes.monitorPrefix') }}: {{ resolveMonitorName(item.monitorProfileId) }}
                  ·
                  {{ $t('classes.teacherPrefix') }}: {{ resolveTeacherName(item.teacherProfileId) }}
                </p>
                <p class="mt-0.5 text-[12px] font-semibold text-slate-700">
                  {{ $t('classes.maxStudentsLabel') }}: {{ item.maxStudents }} ·
                  {{ $t('classes.feePointsLabel') }}: {{ item.feePointsPerLesson }} {{ $t('classes.pointsUnit') }}
                </p>
                <p
                  class="mt-0.5 text-[12px] font-medium text-slate-600"
                  :data-testid="`class-enrolled-count-${item.id}`"
                >
                  {{ $t('classes.enrolledCountLabel', { current: item.activeStudentCount ?? 0, max: item.maxStudents }) }}
                </p>
                <p
                  class="mt-0.5 truncate text-[12px] font-medium text-slate-500"
                  :data-testid="`class-courseware-summary-${item.id}`"
                >
                  {{ classCoursewareSummary(item) || $t('classes.coursewareSummaryEmpty') }}
                </p>
              </div>
              <span
                class="shrink-0 rounded-full border px-2.5 py-0.5 text-[12px] font-bold"
                :class="statusBadgeClass(item.status)"
              >
                {{ statusLabel(item.status) }}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-if="!item.teacherProfileId"
                class="inline-block rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[12px] font-bold text-amber-900"
              >
                {{ $t('classes.unassignedBadge') }}
              </span>
              <span
                v-if="item.autoRenewalPaused"
                class="inline-block rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[12px] font-semibold text-slate-700"
              >
                {{ $t('classes.autoRenewalPausedLabel') }}
              </span>
            </div>
          </div>

          <p
            v-if="item.status === 'ACTIVE' && !item.teacherProfileId"
            class="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] font-medium text-amber-900"
            :data-testid="`class-unassigned-hint-${item.id}`"
          >
            {{ $t('classes.unassignedScheduleHint') }}
          </p>

          <div class="mt-4 flex flex-wrap gap-1.5 border-t border-slate-200/80 pt-3" @click.stop>
            <DreamButton
              variant="compact-pill"
              tone="indigo"
              :data-testid="`class-detail-btn-${item.id}`"
              @click="openClassDetail(item)"
            >
              {{ $t('classes.viewDetailBtn') }}
            </DreamButton>
            <DreamButton
              variant="compact-pill"
              tone="indigo"
              :data-testid="`class-week-calendar-btn-${item.id}`"
              @click="openClassWeekCalendar(item)"
            >
              {{ $t('classes.weekCalendarBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.status === 'ACTIVE'"
              variant="compact-pill"
              tone="indigo"
              :disabled="!item.teacherProfileId"
              :data-testid="`class-availability-btn-${item.id}`"
              @click="openClassAvailability(item)"
            >
              {{ $t('classes.scheduleBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.status === 'ACTIVE'"
              variant="compact-pill"
              tone="amber"
              :data-testid="`class-purchase-btn-${item.id}`"
              @click="openClassPurchase(item)"
            >
              {{ $t('classes.purchaseBtn') }}
            </DreamButton>
            <DreamButton
              v-if="item.status === 'ACTIVE'"
              variant="compact-pill"
              tone="neutral"
              :data-testid="`class-edit-btn-${item.id}`"
              @click="openEditPage(item)"
            >
              {{ $t('classes.editBtn') }}
            </DreamButton>
          </div>
        </DreamCard>
      </div>
    </div>
  </div>
</template>
