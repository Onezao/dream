<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Scope & Category Filter Pills -->
    <section class="space-y-2.5">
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
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-[14px] font-bold text-slate-900">
          {{ t('workspaceShell.ops.todosTitle') }}
        </h2>
        <span class="text-[12px] font-medium text-slate-600">
          {{ items.length }}
        </span>
      </div>

      <div v-if="loading && items.length === 0" class="py-6 text-center text-[12px] text-slate-600">
        {{ t('common.loading') }}
      </div>

      <div v-else-if="items.length > 0" class="space-y-2.5">
        <div
          v-for="item in items"
          :key="item.todoId"
          class="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <OpsRedDot :visible="item.severity === 'urgent'" />
              <span
                :class="[
                  'rounded-md px-2 py-0.5 text-[11px] font-bold',
                  item.severity === 'urgent'
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-amber-50 text-amber-800',
                ]"
              >
                {{ item.todoType }}
              </span>
              <span v-if="item.isCrossGroupRescue" class="text-[11px] font-semibold text-indigo-600">
                {{ t('workspaceShell.ops.crossGroupRescue') }}
              </span>
            </div>
            <span v-if="item.ownerMonitorName" class="text-[11px] font-medium text-slate-600 shrink-0">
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
        </div>

        <div v-if="hasMore" class="pt-2 flex justify-center">
          <DreamButton variant="secondary" :disabled="loading" @click="loadMore">
            {{ loading ? t('common.loading') : t('workspaceShell.loadMore') }}
          </DreamButton>
        </div>
      </div>

      <div
        v-else
        class="py-6 px-4 text-center text-[12px] font-medium text-slate-600 bg-white rounded-xl border border-slate-200"
      >
        {{ t('workspaceShell.ops.emptyTodos') }}
      </div>
    </DreamCard>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import {
  fetchAdminOpsTodos,
  fetchMonitorOpsTodos,
  type AdminOpsTodosQuery,
  type MonitorOpsTodosQuery,
  type OpsTodoItemDto,
  type OpsTodoKeysetCursor,
} from '../../api/workspace';
import { DreamButton, DreamCard, DreamFilterPills, type DreamFilterOption } from '../../components/ui';
import OpsRedDot from '../../components/workspace/OpsRedDot.vue';

const { t } = useI18n();
const route = useRoute();

const isAdmin = computed(() => route.path.startsWith('/admin'));
const scopeFilter = ref<string>('ALL');
const categoryFilter = ref<string>('ALL');
const items = ref<OpsTodoItemDto[]>([]);
const nextCursor = ref<OpsTodoKeysetCursor | null>(null);
const hasMore = ref(false);
const loading = ref(false);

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
