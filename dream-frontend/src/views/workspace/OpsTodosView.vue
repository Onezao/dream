<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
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
        :placeholder="t('workspaceShell.ops.searchPlaceholder')"
      >
        <template #prefix>
          <t-icon name="search" size="16px" class="text-slate-500" />
        </template>
      </DreamFormInput>
      <DreamFilterPills
        :model-value="scopeFilter"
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
    </section>

    <!-- Todo List -->
    <section class="space-y-2.5">
      <div class="flex items-center justify-between gap-2 px-1">
        <h2 class="text-[14px] font-bold text-slate-900">
          {{ t('workspaceShell.ops.todosTitle') }}
        </h2>
        <span class="text-[12px] font-medium text-slate-600">
          {{ filteredItems.length }}
        </span>
      </div>

      <div v-if="loading && items.length === 0" class="py-6 text-center text-[12px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <div v-else-if="filteredItems.length > 0" class="space-y-2.5">
        <DreamCard
          v-for="item in filteredItems"
          :key="item.todoId"
          :variant="item.severity === 'urgent' ? 'rose' : 'amber'"
          padding="p-3.5 space-y-1.5"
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
            <span v-if="item.studentNickname || item.teacherDisplayName" class="font-semibold">
              {{ [item.studentNickname, item.teacherDisplayName].filter(Boolean).join(' · ') }}
            </span>
            <span v-if="item.lessonDate" class="text-slate-600">
              {{ item.lessonDate }} {{ item.startTime ?? '' }}–{{ item.endTime ?? '' }}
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
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import {
  fetchAdminOpsTodos,
  fetchMonitorOpsTodos,
  type AdminOpsTodosQuery,
  type MonitorOpsTodosQuery,
  type OpsTodoItemDto,
  type OpsTodoKeysetCursor,
} from '../../api/workspace';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { DreamButton, DreamCard, DreamFilterPills, DreamFormInput, type DreamFilterOption } from '../../components/ui';
import OpsRedDot from '../../components/workspace/OpsRedDot.vue';
import {
  buildOpsQuickRows,
  type OpsQuickRole,
} from '../../components/workspace/quickTiles';
import { hasOpsRedDot } from '../../components/workspace/workspaceNav';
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
const scopeFilter = ref<string>('ALL');
const categoryFilter = ref<string>('ALL');
const searchKeyword = ref<string>('');
const items = ref<OpsTodoItemDto[]>([]);
const nextCursor = ref<OpsTodoKeysetCursor | null>(null);
const hasMore = ref(false);
const loading = ref(false);

function formatTodoType(todoType: string): string {
  const key = `workspaceShell.ops.todoTypes.${todoType}`;
  return te(key) ? t(key) : t('workspaceShell.ops.todoTypes.SCHEDULING');
}

const filteredItems = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  if (!kw) return items.value;
  return items.value.filter((item) => {
    const label = formatTodoType(item.todoType).toLowerCase();
    return (
      label.includes(kw) ||
      (item.studentNickname?.toLowerCase().includes(kw) ?? false) ||
      (item.teacherDisplayName?.toLowerCase().includes(kw) ?? false) ||
      (item.ownerMonitorName?.toLowerCase().includes(kw) ?? false) ||
      (item.lessonDate?.toLowerCase().includes(kw) ?? false)
    );
  });
});

const scopeOptions = computed<DreamFilterOption[]>(() =>
  isAdmin.value
    ? [
        { value: 'ALL', label: t('workspaceShell.ops.scopeAll') },
        { value: 'MINE', label: t('workspaceShell.ops.scopeMine') },
      ]
    : [
        { value: 'all', label: t('workspaceShell.ops.scopeAll') },
        { value: 'mine', label: t('workspaceShell.ops.scopeMine') },
      ]
);

const categoryOptions = computed<DreamFilterOption[]>(() => {
  const base: DreamFilterOption[] = [
    { value: 'ALL', label: t('workspaceShell.ops.catAll') },
    { value: 'SCHEDULING', label: t('workspaceShell.ops.catScheduling') },
    { value: 'RENEWAL', label: t('workspaceShell.ops.catRenewal') },
    { value: 'REFUND', label: t('workspaceShell.ops.catRefund') },
    { value: 'TRANSFER', label: t('workspaceShell.ops.catTransfer') },
  ];
  if (isAdmin.value) {
    base.push({ value: 'SALARY', label: t('workspaceShell.ops.catSalary') });
  }
  return base;
});

async function fetchTodos(append: boolean): Promise<void> {
  loading.value = true;
  try {
    const cursor = append ? nextCursor.value : null;
    const res = isAdmin.value
      ? await fetchAdminOpsTodos({
          monitorScope: (scopeFilter.value === 'MINE' ? 'MINE' : 'ALL') as AdminOpsTodosQuery['monitorScope'],
          category: categoryFilter.value as AdminOpsTodosQuery['category'],
          ...(cursor
            ? { cursorTier: cursor.tierRank, cursorTs: cursor.sortTs, cursorId: cursor.itemId }
            : {}),
        })
      : await fetchMonitorOpsTodos({
          ownership: (scopeFilter.value === 'mine' ? 'mine' : 'all') as MonitorOpsTodosQuery['ownership'],
          category: categoryFilter.value as MonitorOpsTodosQuery['category'],
          ...(cursor
            ? { cursorTier: cursor.tierRank, cursorTs: cursor.sortTs, cursorId: cursor.itemId }
            : {}),
        });

    items.value = append ? [...items.value, ...res.items] : res.items;
    nextCursor.value = res.nextCursor;
    hasMore.value = res.hasMore;
  } catch {
    // Keep existing items on transient error
  } finally {
    loading.value = false;
  }
}

function handleScopeChange(val: string): void {
  scopeFilter.value = val;
  void fetchTodos(false);
}

function handleCategoryChange(val: string): void {
  categoryFilter.value = val;
  void fetchTodos(false);
}

function loadMore(): void {
  if (!hasMore.value || loading.value) return;
  void fetchTodos(true);
}

onMounted(() => {
  scopeFilter.value = isAdmin.value ? 'ALL' : 'all';
  const queryCategory = typeof route.query.category === 'string' ? route.query.category : '';
  if (queryCategory) {
    categoryFilter.value = queryCategory;
  }
  void fetchTodos(false);
});
</script>
