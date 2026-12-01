<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamButton,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  DreamRoleBanner,
  type DreamSelectOption,
  type WorkspaceRole,
} from '../../components/ui';
import {
  getAvailabilityBoard,
  type AvailabilityBoardDto,
  type AvailabilityTeacherSummary,
} from '../../api/scheduling';
import { listAdminPriceTiers } from '../../api/staff';
import { listAdminStudents, listMonitorStudents, listParentStudents } from '../../api/students';
import { parseApiFormError } from '../../utils/apiError';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const bannerRole = computed<WorkspaceRole>(() => {
  if (authStore.hasAnyRole(['admin'])) return 'admin';
  if (authStore.hasAnyRole(['monitor'])) return 'monitor';
  return 'parent';
});

const mode = ref<'TEMP' | 'FIXED' | 'GROUP'>('TEMP');
const priceTier = ref<string>('ALL');
const selectedStudentId = ref<string>('');
const dateFrom = ref<string>('');
const dateTo = ref<string>('');

const loading = ref(false);
const pageError = ref('');
const board = ref<AvailabilityBoardDto | null>(null);
const priceTierOptions = ref<Array<{ value: string; label: string }>>([]);
const studentOptions = ref<DreamSelectOption[]>([]);

const modeOptions = computed(() => [
  { value: 'TEMP', label: t('scheduling.modeTemp') },
  { value: 'FIXED', label: t('scheduling.modeFixed') },
  { value: 'GROUP', label: t('scheduling.modeGroup') },
]);

async function loadFilters(): Promise<void> {
  try {
    const tiers = await listAdminPriceTiers().catch(() => []);
    priceTierOptions.value = [
      { value: 'ALL', label: t('scheduling.allPriceTiers') },
      ...tiers
        .filter((tier) => tier.status === 'ACTIVE')
        .map((tier) => ({
          value: String(tier.points),
          label: t('scheduling.priceTierUnit', { points: tier.points }),
        })),
    ];

    if (authStore.hasAnyRole(['admin'])) {
      const students = await listAdminStudents();
      studentOptions.value = students.map((s) => ({ value: s.id, label: s.nickname }));
    } else if (authStore.hasAnyRole(['monitor'])) {
      const students = await listMonitorStudents();
      studentOptions.value = students.map((s) => ({ value: s.id, label: s.nickname }));
    } else if (authStore.hasAnyRole(['parent'])) {
      const students = await listParentStudents();
      studentOptions.value = students.map((s) => ({ value: s.id, label: s.nickname }));
    }
  } catch {
    priceTierOptions.value = [{ value: 'ALL', label: t('scheduling.allPriceTiers') }];
  }
}

async function loadBoard(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    board.value = await getAvailabilityBoard({
      mode: mode.value,
      studentProfileId: selectedStudentId.value || undefined,
      priceTier: priceTier.value !== 'ALL' ? Number(priceTier.value) : undefined,
      dateFrom: dateFrom.value || undefined,
      dateTo: dateTo.value || undefined,
    });
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

function openTeacherCalendar(teacher: AvailabilityTeacherSummary): void {
  router.push({
    path: '/calendar',
    query: {
      teacherId: teacher.teacherId,
      mode: mode.value,
      ...(selectedStudentId.value ? { studentProfileId: selectedStudentId.value } : {}),
    },
  });
}

watch([mode, priceTier, selectedStudentId], () => {
  loadBoard();
});

onMounted(async () => {
  await loadFilters();
  await loadBoard();
});
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-20">
    <DreamRoleBanner
      :role="bannerRole"
      :title="t('scheduling.boardTitle')"
      :subtitle="board ? `${board.dateFrom} ~ ${board.dateTo}` : ''"
      show-back
      @back="router.back()"
    />

    <div class="mx-auto max-w-3xl space-y-3 px-3 py-3">
      <!-- Filters Card -->
      <div class="space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5">
        <DreamFilterPills
          :model-value="mode"
          :options="modeOptions"
          size="md"
          @update:model-value="(val) => (mode = val as 'TEMP' | 'FIXED' | 'GROUP')"
        />

        <DreamFilterPills
          v-if="priceTierOptions.length > 0"
          :model-value="priceTier"
          :options="priceTierOptions"
          size="sm"
          @update:model-value="(val) => (priceTier = String(val))"
        />

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <DreamDrawerSelect
            v-if="studentOptions.length > 0"
            v-model="selectedStudentId"
            :label="t('scheduling.studentOptional')"
            :options="studentOptions"
            :drawer-title="t('scheduling.studentOptional')"
            searchable
          />
          <DreamFormInput
            v-model="dateFrom"
            type="text"
            placeholder="YYYY-MM-DD"
            :label="t('scheduling.dateRangeLabel')"
            @change="loadBoard"
          />
          <DreamFormInput
            v-model="dateTo"
            type="text"
            placeholder="YYYY-MM-DD"
            :label="t('scheduling.dateRangeLabel')"
            @change="loadBoard"
          />
        </div>
      </div>

      <div
        v-if="pageError"
        role="alert"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <div
        v-if="loading"
        class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="!board || board.teachers.length === 0"
        class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('scheduling.emptyTeachers') }}
      </div>

      <!-- Teacher Cards -->
      <div v-else class="space-y-2.5">
        <div
          v-for="teacher in board.teachers"
          :key="teacher.teacherId"
          class="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5"
        >
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="truncate text-[15px] font-bold text-slate-900">
                  {{ teacher.displayName }}
                </span>
                <span
                  v-if="teacher.priceTierPoints"
                  class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700"
                >
                  {{ t('scheduling.priceTierUnit', { points: teacher.priceTierPoints }) }}
                </span>
              </div>
              <div class="mt-0.5 flex items-center gap-2 text-[12px] text-slate-600">
                <span class="font-medium text-emerald-700">
                  {{ t('scheduling.openSlotsCount', { count: teacher.openSlotCount }) }}
                </span>
                <span>·</span>
                <span>{{ t('scheduling.matchScore', { score: teacher.matchScore }) }}</span>
              </div>
            </div>

            <DreamButton variant="primary" @click="openTeacherCalendar(teacher)">
              {{ t('scheduling.goToCalendar') }}
            </DreamButton>
          </div>

          <!-- Compact Date Availability Chips -->
          <div class="flex flex-wrap gap-1.5">
            <div
              v-for="(slots, dateStr) in teacher.availableByDate"
              :key="dateStr"
              class="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px]"
            >
              <span class="font-mono font-semibold text-slate-700">{{ String(dateStr).slice(5) }}</span>
              <span class="ml-1 text-emerald-700 font-semibold">{{ slots.length }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
