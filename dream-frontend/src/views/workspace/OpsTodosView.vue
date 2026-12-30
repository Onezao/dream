<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Ops Center Header Strip -->
    <div class="flex items-center justify-between gap-2 px-0.5">
      <h1 class="text-[16px] font-bold text-slate-900">
        {{ t('workspaceShell.ops.centerTitle') }}
      </h1>
      <router-link
        :to="isAdmin ? '/admin/reports' : '/monitor/reports'"
        data-testid="ops-open-reports-link"
        class="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-[12px] font-semibold text-indigo-700 transition hover:bg-indigo-100"
      >
        <span>{{ t('workspaceShell.ops.openReports') }}</span>
        <t-icon name="chevron-right" size="14px" />
      </router-link>
    </div>

    <!-- Ops Center Quick Tiles (教务中心金刚位) -->
    <section class="space-y-3">
      <div v-for="row in opsQuickRows" :key="row.key" class="grid grid-cols-4 gap-2">
        <button
          v-for="tile in row.items"
          :key="tile.id"
          type="button"
          :data-testid="tile.badgeKey ? `ops-${tile.badgeKey}` : undefined"
          class="relative flex flex-col items-center gap-1 rounded-xl border border-slate-200 bg-slate-50/70 px-0.5 py-2 transition active:scale-95"
          @click="router.push(tile.to)"
        >
          <span
            class="grid h-8 w-8 place-items-center rounded-full border border-slate-200 bg-white text-indigo-600"
          >
            <t-icon :name="tile.icon" size="16px" />
          </span>
          <span class="max-w-full truncate text-[12px] font-semibold text-slate-700">
            {{ t(tile.labelKey) }}
          </span>
          <OpsRedDot
            v-if="tile.badgeKey"
            :visible="showDot(tile.badgeKey)"
            class="absolute right-2 top-2 ring-2 ring-white"
          />
        </button>
      </div>
    </section>

    <!-- Search & Filter Pills -->
    <section class="space-y-2.5">
      <DreamFormInput
        v-model.trim="searchKeyword"
        type="text"
        clearable
        maxlength="64"
        :placeholder="t('workspaceShell.ops.searchPlaceholder')"
      >
        <template #prefix>
          <t-icon name="search" size="16px" class="text-slate-500" />
        </template>
      </DreamFormInput>
      <DreamFilterPills
        :model-value="monitorScope"
        :options="scopeOptions"
        size="sm"
        @update:model-value="handleScopeChange"
      />
      <DreamFilterPills
        :model-value="categoryFilter"
        :options="categoryOptions"
        size="sm"
        @update:model-value="handleCategoryChange"
      />
      <div v-if="isAdmin && monitorScope === 'SPECIFIC'" class="px-0.5">
        <DreamDrawerSelect
          v-model="selectedMonitorId"
          :label="t('workspaceShell.ops.scopeSpecific')"
          :placeholder="t('workspaceShell.ops.selectMonitor')"
          :options="monitorOptions"
          variant="field"
          searchable
          @change="handleMonitorChange"
        />
      </div>
    </section>

    <!-- Todo List -->
    <section class="space-y-2.5">
      <div class="flex items-center justify-between gap-2 px-1">
        <h2 class="text-[14px] font-bold text-slate-900">
          {{ t('workspaceShell.ops.todosTitle') }}
        </h2>
        <span class="text-[12px] font-medium text-slate-600">
          {{ counts.ALL ?? 0 }}
        </span>
      </div>

      <div v-if="loading && items.length === 0" class="py-6 text-center text-[12px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <div v-else-if="items.length > 0" class="space-y-2.5">
        <DreamCard
          v-for="item in items"
          :key="item.todoId"
          :variant="item.severity === 'urgent' ? 'rose' : 'amber'"
          padding="p-3.5 space-y-1.5"
          :class="{ 'cursor-pointer': todoTarget(item) }"
          :role="todoTarget(item) ? 'button' : undefined"
          :tabindex="todoTarget(item) ? 0 : undefined"
          :aria-label="todoTarget(item) ? t('workspaceShell.ops.openTodo') : undefined"
          @click="openTodo(item)"
          @keydown.enter="openTodo(item)"
          @keydown.space.prevent="openTodo(item)"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <OpsRedDot :visible="item.severity === 'urgent'" />
              <span
                :class="[
                  'rounded-md px-2 py-0.5 text-[12px] font-bold',
                  item.severity === 'urgent'
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-amber-100 text-amber-900',
                ]"
              >
                {{ formatTodoType(item.todoType) }}
              </span>
              <span v-if="item.isCrossGroupRescue" class="text-[12px] font-semibold text-indigo-600">
                {{ t('workspaceShell.ops.crossGroupRescue') }}
              </span>
            </div>
            <span v-if="item.ownerMonitorName" class="text-[12px] font-medium text-slate-600 shrink-0">
              {{ item.ownerMonitorName }}
            </span>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-700">
            <span v-if="formatTodoSubject(item)" class="font-semibold">
              {{ formatTodoSubject(item) }}
            </span>
            <span v-if="item.lessonDate" class="flex flex-wrap items-center gap-1.5 text-slate-600">
              <span>{{ item.lessonDate }} {{ item.startTime ?? '' }}–{{ item.endTime ?? '' }}</span>
              <span
                v-if="item.lessonCount && item.lessonCount > 1"
                data-testid="ops-todo-lesson-count-pill"
                class="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-800"
              >
                {{ t('workspaceShell.ops.lessonCountPill', { n: item.lessonCount }) }}
              </span>
            </span>
          </div>
        </DreamCard>

        <div v-if="hasMore" class="pt-2 flex justify-center">
          <DreamButton variant="secondary" :disabled="loading" @click="loadMore">
            {{ loading ? t('common.loading') : t('workspaceShell.loadMore') }}
          </DreamButton>
        </div>
      </div>

      <DreamCard v-else variant="neutral" padding="py-6 px-4 text-center">
        <p class="text-[12px] font-medium text-slate-600">
          {{ t('workspaceShell.ops.emptyTodos') }}
        </p>
      </DreamCard>
    </section>

    <DreamBottomSheet
      v-model:visible="subSheetVisible"
      :title="subSheetTitle"
      :subtitle="subSheetSubtitle"
      :error-message="subSheetError"
      destroy-on-close
    >
      <M3bActionDrawerContent
        v-if="activeSubTodo"
        :timeslot-id="activeSubTodo.tsId ?? activeSubTodo.timeslotIds?.[0] ?? null"
        :timeslot-ids="
          activeSubTodo.timeslotIds && activeSubTodo.timeslotIds.length > 0
            ? activeSubTodo.timeslotIds
            : activeSubTodo.tsId
              ? [activeSubTodo.tsId]
              : undefined
        "
        :consecutive-cells="activeSubConsecutiveCells"
        :lesson-date="activeSubTodo.lessonDate ?? ''"
        :slot-start-at="activeSubTodo.startTime ?? ''"
        :slot-end-at="activeSubTodo.endTime ?? ''"
        :teacher-id="activeSubTodo.teacherId ?? null"
        :original-teacher-id="activeSubTodo.teacherId ?? null"
        :student-profile-id="activeSubTodo.studentProfileId ?? null"
        :is-group="Boolean(activeSubTodo.isGroup)"
        :is-staff="true"
        :is-admin="isAdmin"
        :my-monitor-profile-id="myMonitorProfileId"
        :leave-state="'PENDING_REASSIGN'"
        :ticket-id="activeSubTodo.todoId"
        :status="'SCHEDULED'"
        :color="'RED_LEAVE_PENDING'"
        :is-cross-group-rescue="Boolean(activeSubTodo.isCrossGroupRescue)"
        :show-view-calendar-link="true"
        @done="handleSubTodoDone"
        @error="(msg) => (subSheetError = msg)"
        @view-calendar="handleViewSubCalendar"
        @open-calendar-week="handleViewSubCalendar"
      />
    </DreamBottomSheet>
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import {
  fetchAdminOpsTodos,
  fetchMonitorOpsTodos,
  type AdminOpsTodosQuery,
  type MonitorOpsTodosQuery,
  type OpsTodoCategory,
  type OpsTodoCountsDto,
  type OpsTodoItemDto,
  type OpsTodoKeysetCursor,
} from '../../api/workspace';
import { listAdminMonitors } from '../../api/staff';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  type DreamFilterOption,
  type DreamSelectOption,
} from '../../components/ui';
import M3bActionDrawerContent from '../../components/calendar/M3bActionDrawerContent.vue';
import type { CalendarGridCellDto } from '../../api/calendar';
import OpsRedDot from '../../components/workspace/OpsRedDot.vue';
import {
  buildOpsQuickRows,
  type OpsQuickRole,
} from '../../components/workspace/quickTiles';
import { hasOpsRedDot } from '../../components/workspace/workspaceNav';
import { resolveOpsTodoTarget } from '../../utils/opsTodoNavigation';
import { useAuthStore } from '../../stores/auth';
import { useBadgeStore } from '../../stores/badge';
import type { OpsBadgesDto } from '../../api/badges';

const { t, te } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const badgeStore = useBadgeStore();

const opsRole = computed<OpsQuickRole>(() =>
  route.path.startsWith('/admin') ? 'admin' : 'monitor'
);
const isAdmin = computed(() => opsRole.value === 'admin');

const opsQuickRows = computed(() => buildOpsQuickRows(opsRole.value));

function showDot(key: keyof OpsBadgesDto): boolean {
  return hasOpsRedDot(
    key,
    badgeStore.opsBadges,
    opsRole.value,
    opsRole.value === 'admin' && authStore.isPermanentPrimary
  );
}

const monitorScope = ref<string>(isAdmin.value ? 'ALL' : 'all');
const categoryFilter = ref<string>('ALL');
const searchKeyword = ref<string>('');
const items = ref<OpsTodoItemDto[]>([]);
const counts = ref<Partial<OpsTodoCountsDto>>({});
const nextCursor = ref<OpsTodoKeysetCursor | null>(null);
const hasMore = ref(false);
const loading = ref(false);
const monitorOptions = ref<DreamSelectOption[]>([]);
const selectedMonitorId = ref<string>('');
const subSheetVisible = ref(false);
const activeSubTodo = ref<OpsTodoItemDto | null>(null);
const subSheetError = ref('');

const myMonitorProfileId = computed(
  () => authStore.dreamContext?.monitorProfile?.id ?? null
);

const subSheetTitle = computed(() => {
  const item = activeSubTodo.value;
  if (!item) return '';
  return formatTodoSubject(item) || formatTodoType(item.todoType);
});

const subSheetSubtitle = computed(() => {
  const item = activeSubTodo.value;
  if (!item?.lessonDate) return '';
  const timeRange = [item.startTime, item.endTime].filter(Boolean).join('–');
  const countPart =
    item.lessonCount && item.lessonCount > 1
      ? ` · ${t('workspaceShell.ops.lessonCountPill', { n: item.lessonCount })}`
      : '';
  return `${item.lessonDate}${timeRange ? ` ${timeRange}` : ''}${countPart}`;
});

const activeSubConsecutiveCells = computed<CalendarGridCellDto[]>(() => {
  const item = activeSubTodo.value;
  if (!item || !item.lessonDate) return [];
  const isGroup = Boolean(item.isGroup);
  const rawSlots =
    item.slots && item.slots.length > 0
      ? item.slots
      : item.tsId && item.startTime && item.endTime
        ? [
            {
              tsId: item.tsId,
              ticketId: item.todoId,
              startTime: item.startTime,
              endTime: item.endTime,
            },
          ]
        : [];
  return rawSlots.map((slot) => ({
    lessonDate: item.lessonDate!,
    slotStartAt: slot.startTime,
    slotEndAt: slot.endTime,
    color: 'RED_LEAVE_PENDING',
    spanRows: isGroup ? 2 : 1,
    timeslotId: slot.tsId,
    ticketId: slot.ticketId,
    leaveState: 'PENDING_REASSIGN',
    status: 'SCHEDULED',
    studentProfileId: item.studentProfileId ?? null,
    studentNickname: item.studentNickname ?? null,
    classId: item.classId ?? null,
    className: item.className ?? null,
    originalTeacherId: item.teacherId ?? null,
    currentTeacherId: item.teacherId ?? null,
    isReadOnly: false,
  }));
});

const ADMIN_CATEGORIES: OpsTodoCategory[] = [
  'ALL',
  'SCHEDULING',
  'RENEWAL',
  'REFUND',
  'TRANSFER',
  'SALARY',
];
const MONITOR_CATEGORIES: OpsTodoCategory[] = ['ALL', 'SCHEDULING', 'RENEWAL', 'TRANSFER'];

const CATEGORY_COUNT_LABEL_KEYS: Record<OpsTodoCategory, string> = {
  ALL: 'workspaceShell.ops.catAllCount',
  SCHEDULING: 'workspaceShell.ops.catSchedulingCount',
  RENEWAL: 'workspaceShell.ops.catRenewalCount',
  REFUND: 'workspaceShell.ops.catRefundCount',
  TRANSFER: 'workspaceShell.ops.catTransferCount',
  SALARY: 'workspaceShell.ops.catSalaryCount',
};

function formatTodoType(todoType: string): string {
  const key = `workspaceShell.ops.todoTypes.${todoType}`;
  return te(key) ? t(key) : t('workspaceShell.ops.todoTypes.SCHEDULING');
}

function formatTodoSubject(item: OpsTodoItemDto): string {
  const primary = item.isGroup
    ? item.className || item.studentNickname
    : item.studentNickname;
  return [primary, item.teacherDisplayName].filter(Boolean).join(' · ');
}

function isInPlaceSubTodo(item: OpsTodoItemDto): boolean {
  if (item.todoType !== 'SUB_REQUIRED') return false;
  const ids =
    item.timeslotIds && item.timeslotIds.length > 0
      ? item.timeslotIds
      : item.tsId
        ? [item.tsId]
        : [];
  return ids.length > 0 && Boolean(item.lessonDate) && Boolean(item.startTime);
}

function todoTarget(item: OpsTodoItemDto): string | null {
  return resolveOpsTodoTarget(item, isAdmin.value ? 'admin' : 'monitor');
}

function openTodo(item: OpsTodoItemDto): void {
  if (isInPlaceSubTodo(item)) {
    activeSubTodo.value = item;
    subSheetError.value = '';
    subSheetVisible.value = true;
    return;
  }
  const target = todoTarget(item);
  if (target) {
    void router.push(target);
  }
}

function handleSubTodoDone(): void {
  subSheetVisible.value = false;
  activeSubTodo.value = null;
  subSheetError.value = '';
  void fetchTodos(false);
}

function handleViewSubCalendar(payload: { teacherId: string; lessonDate: string }): void {
  subSheetVisible.value = false;
  activeSubTodo.value = null;
  subSheetError.value = '';
  void router.push({
    path: '/calendar',
    query: {
      ...(payload.teacherId ? { teacherId: payload.teacherId } : {}),
      ...(payload.lessonDate ? { lessonDate: payload.lessonDate } : {}),
      from: 'ops',
    },
  });
}

const scopeOptions = computed<DreamFilterOption[]>(() =>
  isAdmin.value
    ? [
        { value: 'ALL', label: t('workspaceShell.ops.scopeAll') },
        { value: 'MINE', label: t('workspaceShell.ops.scopeMine') },
        { value: 'SPECIFIC', label: t('workspaceShell.ops.scopeSpecific') },
      ]
    : [
        { value: 'all', label: t('workspaceShell.ops.scopeAll') },
        { value: 'mine', label: t('workspaceShell.ops.scopeMine') },
      ]
);

const allowedCategories = computed<OpsTodoCategory[]>(() =>
  isAdmin.value ? ADMIN_CATEGORIES : MONITOR_CATEGORIES
);

const categoryOptions = computed<DreamFilterOption[]>(() =>
  allowedCategories.value.map((value) => ({
    value,
    label: t(CATEGORY_COUNT_LABEL_KEYS[value], { n: counts.value[value] ?? 0 }),
  }))
);

let requestSeq = 0;
let searchTimer: ReturnType<typeof setTimeout> | null = null;

async function loadMonitors(): Promise<void> {
  try {
    const list = await listAdminMonitors();
    monitorOptions.value = list.map((monitor) => ({
      value: monitor.id,
      label: monitor.displayName,
      description: monitor.accountId,
    }));
  } catch {
    monitorOptions.value = [];
  }
}

async function fetchTodos(append: boolean): Promise<void> {
  const seq = ++requestSeq;
  if (isAdmin.value && monitorScope.value === 'SPECIFIC' && !selectedMonitorId.value) {
    loading.value = false;
    return;
  }

  loading.value = true;
  try {
    const cursor = append ? nextCursor.value : null;
    const keyword = searchKeyword.value.trim();
    const commonQuery = {
      ...(keyword ? { keyword } : {}),
      ...(cursor
        ? { cursorTier: cursor.tierRank, cursorTs: cursor.sortTs, cursorId: cursor.itemId }
        : {}),
    };

    const res = isAdmin.value
      ? await fetchAdminOpsTodos({
          ...commonQuery,
          monitorScope: monitorScope.value as AdminOpsTodosQuery['monitorScope'],
          category: categoryFilter.value as AdminOpsTodosQuery['category'],
          ...(monitorScope.value === 'SPECIFIC'
            ? { monitorProfileId: selectedMonitorId.value }
            : {}),
        })
      : await fetchMonitorOpsTodos({
          ...commonQuery,
          category: categoryFilter.value as MonitorOpsTodosQuery['category'],
          ownership: (monitorScope.value === 'mine' ? 'mine' : 'all') as MonitorOpsTodosQuery['ownership'],
        });

    if (seq !== requestSeq) return;

    items.value = append ? [...items.value, ...res.items] : res.items;
    counts.value = res.counts;
    nextCursor.value = res.nextCursor;
    hasMore.value = res.hasMore;
  } catch {
    // Keep existing items on transient error
  } finally {
    if (seq === requestSeq) {
      loading.value = false;
    }
  }
}

function handleScopeChange(val: string): void {
  monitorScope.value = val;
  if (val === 'SPECIFIC' && !selectedMonitorId.value) {
    return;
  }
  void fetchTodos(false);
}

function handleMonitorChange(val: string): void {
  selectedMonitorId.value = val;
  if (!val) {
    if (monitorScope.value === 'SPECIFIC') {
      monitorScope.value = 'ALL';
      void fetchTodos(false);
    }
    return;
  }
  if (monitorScope.value === 'SPECIFIC') {
    void fetchTodos(false);
  }
}

function handleCategoryChange(val: string): void {
  categoryFilter.value = val;
  void fetchTodos(false);
}

function loadMore(): void {
  if (!hasMore.value || loading.value) return;
  void fetchTodos(true);
}

watch(searchKeyword, () => {
  if (searchTimer) {
    clearTimeout(searchTimer);
  }
  searchTimer = setTimeout(() => {
    searchTimer = null;
    void fetchTodos(false);
  }, 300);
});

onMounted(() => {
  monitorScope.value = isAdmin.value ? 'ALL' : 'all';
  const queryCategory = typeof route.query.category === 'string' ? route.query.category : '';
  categoryFilter.value =
    queryCategory && allowedCategories.value.includes(queryCategory as OpsTodoCategory)
      ? queryCategory
      : 'ALL';
  if (isAdmin.value) {
    void loadMonitors();
  }
  void fetchTodos(false);
});

onBeforeUnmount(() => {
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
});
</script>
