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
  DreamModal,
  type DreamSelectOption,
} from '../../components/ui';
import {
  getAvailabilityBoard,
  type AvailabilityBoardDto,
  type AvailabilityTeacherSummary,
} from '../../api/scheduling';
import { listAdminPriceTiers } from '../../api/staff';
import { listAdminStudents, listMonitorStudents, listParentStudents } from '../../api/students';
import { listClasses } from '../../api/classesCourseware';
import { parseApiFormError } from '../../utils/apiError';

const { t, tm } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

type PeriodFilter = 'ALL' | 'AM' | 'NOON' | 'PM' | 'EVE';

const mode = ref<'TEMP' | 'FIXED' | 'GROUP'>('TEMP');
const priceTier = ref<string>('ALL');
const selectedStudentId = ref<string>('');
const selectedClassId = ref<string>('');
const dateFrom = ref<string>('');
const dateTo = ref<string>('');
const quickWeek = ref<'THIS_WEEK' | 'NEXT_WEEK' | ''>('THIS_WEEK');
const periodFilter = ref<PeriodFilter>('ALL');
const rulesModalVisible = ref(false);

const loading = ref(false);
const pageError = ref('');
const board = ref<AvailabilityBoardDto | null>(null);
const priceTierOptions = ref<Array<{ value: string; label: string }>>([]);
const studentOptions = ref<DreamSelectOption[]>([]);
const classOptions = ref<DreamSelectOption[]>([]);

const modeOptions = computed(() => [
  { value: 'TEMP', label: t('scheduling.modeTemp') },
  { value: 'FIXED', label: t('scheduling.modeFixed') },
  { value: 'GROUP', label: t('scheduling.modeGroup') },
]);

const periodOptions = computed(() => [
  { value: 'ALL', label: t('scheduling.periodAll') },
  { value: 'AM', label: t('scheduling.periodMorning') },
  { value: 'NOON', label: t('scheduling.periodNoon') },
  { value: 'PM', label: t('scheduling.periodAfternoon') },
  { value: 'EVE', label: t('scheduling.periodEvening') },
]);

const quickWeekOptions = computed(() => [
  { value: 'THIS_WEEK', label: t('scheduling.thisWeek') },
  { value: 'NEXT_WEEK', label: t('scheduling.nextWeek') },
]);

const weekdaysShort = computed(() => tm('scheduling.weekdaysShort') as string[]);

function applyQuickWeek(which: 'THIS_WEEK' | 'NEXT_WEEK'): void {
  quickWeek.value = which;
  const now = new Date();
  const day = now.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const offsetDays = which === 'NEXT_WEEK' ? 7 : 0;
  const mon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + diffToMon + offsetDays));
  const sun = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate() + 6));
  dateFrom.value = mon.toISOString().slice(0, 10);
  dateTo.value = sun.toISOString().slice(0, 10);
}

function matchesPeriod(slot: string): boolean {
  if (periodFilter.value === 'ALL') return true;
  if (periodFilter.value === 'AM') return slot < '12:00';
  if (periodFilter.value === 'NOON') return slot >= '12:00' && slot < '14:00';
  if (periodFilter.value === 'PM') return slot >= '14:00' && slot < '18:00';
  return slot >= '18:00';
}

function filteredTeacherSlots(teacher: AvailabilityTeacherSummary, dateStr: string): string[] {
  const raw = teacher.availableByDate[dateStr] ?? [];
  return raw.filter(matchesPeriod);
}

function filteredOpenSlotCount(teacher: AvailabilityTeacherSummary): number {
  if (periodFilter.value === 'ALL') return teacher.openSlotCount;
  return Object.values(teacher.availableByDate).reduce(
    (sum, list) => sum + list.filter(matchesPeriod).length,
    0
  );
}

const boardDays = computed<Array<{ dateStr: string; shortLabel: string; weekdayLabel: string }>>(() => {
  const startStr = board.value?.dateFrom || dateFrom.value;
  if (!startStr) return [];
  const [y, m, d] = startStr.split('-').map(Number);
  if (!y || !m || !d) return [];
  const result: Array<{ dateStr: string; shortLabel: string; weekdayLabel: string }> = [];
  for (let i = 0; i < 7; i += 1) {
    const dt = new Date(Date.UTC(y, m - 1, d + i));
    const dateStr = dt.toISOString().slice(0, 10);
    const wdIdx = (dt.getUTCDay() + 6) % 7;
    result.push({
      dateStr,
      shortLabel: dateStr.slice(5),
      weekdayLabel: weekdaysShort.value[wdIdx] ?? '',
    });
  }
  return result;
});

function isMyGroupTeacher(teacher: AvailabilityTeacherSummary): boolean | null {
  const myMonId = authStore.dreamContext?.monitorProfile?.id;
  if (!myMonId || !teacher.monitorProfileId) return null;
  return teacher.monitorProfileId === myMonId;
}

async function loadFilters(): Promise<void> {
  try {
    const [tiers, classes] = await Promise.all([
      listAdminPriceTiers().catch(() => []),
      listClasses().catch(() => []),
    ]);
    priceTierOptions.value = [
      { value: 'ALL', label: t('scheduling.allPriceTiers') },
      ...tiers
        .filter((tier) => tier.status === 'ACTIVE')
        .map((tier) => ({
          value: String(tier.points),
          label: t('scheduling.priceTierUnit', { points: tier.points }),
        })),
    ];
    classOptions.value = classes.map((c) => ({ value: c.id, label: c.shortName || c.name }));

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
      classId: selectedClassId.value || undefined,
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
      ...(selectedClassId.value ? { classId: selectedClassId.value } : {}),
    },
  });
}

function handleQuickWeekChange(val: string | number): void {
  const next = val as 'THIS_WEEK' | 'NEXT_WEEK';
  applyQuickWeek(next);
  loadBoard();
}

watch([mode, priceTier, selectedStudentId, selectedClassId], () => {
  loadBoard();
});

onMounted(async () => {
  applyQuickWeek('THIS_WEEK');
  await loadFilters();
  await loadBoard();
});
</script>

<template>
  <div class="min-h-screen bg-white pb-6">
    <div class="mx-auto max-w-3xl space-y-3 px-3 py-3">
      <!-- Step 1 -> Step 2 Indicator + Rules -->
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
        <div class="flex flex-wrap items-center gap-2 text-[12px]">
          <span class="rounded-full bg-indigo-600 px-2.5 py-0.5 font-semibold text-white">
            {{ t('scheduling.step1Label') }}
          </span>
          <span class="text-slate-600">→</span>
          <span class="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 font-medium text-slate-600">
            {{ t('scheduling.step2Label') }}
          </span>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold text-indigo-600 hover:bg-indigo-50"
          @click="rulesModalVisible = true"
        >
          <t-icon name="info-circle" size="14px" />
          {{ t('scheduling.rulesBtn') }}
        </button>
      </div>

      <!-- Filters Card -->
      <div class="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <DreamFilterPills
            :model-value="quickWeek"
            :options="quickWeekOptions"
            size="sm"
            @update:model-value="handleQuickWeekChange"
          />
          <span
            v-if="board"
            class="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600"
          >
            {{ board.dateFrom }} ~ {{ board.dateTo }}
          </span>
        </div>

        <DreamFilterPills
          :model-value="mode"
          :options="modeOptions"
          size="md"
          @update:model-value="(val) => (mode = val as 'TEMP' | 'FIXED' | 'GROUP')"
        />

        <div class="flex flex-wrap items-center justify-between gap-2">
          <DreamFilterPills
            v-if="priceTierOptions.length > 0"
            :model-value="priceTier"
            :options="priceTierOptions"
            size="sm"
            @update:model-value="(val) => (priceTier = String(val))"
          />
          <DreamFilterPills
            :model-value="periodFilter"
            :options="periodOptions"
            size="sm"
            @update:model-value="(val) => (periodFilter = val as PeriodFilter)"
          />
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <DreamDrawerSelect
            v-if="mode !== 'GROUP' && studentOptions.length > 0"
            v-model="selectedStudentId"
            :label="t('scheduling.studentOptional')"
            :options="studentOptions"
            :drawer-title="t('scheduling.studentOptional')"
            searchable
            allow-reset
          />
          <DreamDrawerSelect
            v-else-if="mode === 'GROUP' && classOptions.length > 0"
            v-model="selectedClassId"
            :label="t('scheduling.groupClassOptional')"
            :options="classOptions"
            :drawer-title="t('scheduling.groupClassOptional')"
            searchable
            allow-reset
          />
          <DreamFormInput
            v-model="dateFrom"
            type="text"
            placeholder="YYYY-MM-DD"
            :label="t('scheduling.dateRangeLabel')"
            @change="quickWeek = ''; loadBoard()"
          />
          <DreamFormInput
            v-model="dateTo"
            type="text"
            placeholder="YYYY-MM-DD"
            :label="t('scheduling.dateRangeLabel')"
            @change="quickWeek = ''; loadBoard()"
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
        class="rounded-2xl border border-slate-200 bg-slate-50/70 p-8 text-center text-[13px] text-slate-600"
      >
        {{ t('common.loading') }}
      </div>

      <div
        v-else-if="!board || board.teachers.length === 0"
        class="rounded-2xl border border-slate-200 bg-slate-50/70 p-8 text-center text-[13px] text-slate-600"
      >
        {{ t('scheduling.emptyTeachers') }}
      </div>

      <!-- Teacher Cards (Neutral Surface + 7-Column Matrix + Compact Action Pill) -->
      <div v-else class="space-y-2.5">
        <DreamCard
          v-for="teacher in board.teachers"
          :key="teacher.teacherId"
          variant="neutral"
          padding="p-3.5"
        >
          <div class="space-y-2.5">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="truncate text-[15px] font-bold text-slate-900">
                    {{ teacher.displayName }}
                  </span>
                  <span
                    v-if="teacher.priceTierPoints"
                    class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700"
                  >
                    {{ t('scheduling.priceTierUnit', { points: teacher.priceTierPoints }) }}
                  </span>
                  <span
                    v-if="isMyGroupTeacher(teacher) !== null"
                    :class="[
                      'rounded-full px-2 py-0.5 text-[10px] font-bold',
                      isMyGroupTeacher(teacher)
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-slate-100 text-slate-600',
                    ]"
                  >
                    {{ isMyGroupTeacher(teacher) ? t('scheduling.ownershipMine') : t('scheduling.ownershipOther') }}
                  </span>
                </div>
                <div class="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-slate-600">
                  <span class="font-semibold text-emerald-700">
                    {{ t('scheduling.openSlotsCount', { count: filteredOpenSlotCount(teacher) }) }}
                  </span>
                  <span>·</span>
                  <span class="font-semibold text-indigo-700">
                    {{ t('scheduling.matchScore', { score: teacher.matchScore }) }}
                  </span>
                </div>
              </div>

              <DreamButton
                variant="compact-pill"
                tone="indigo"
                @click="openTeacherCalendar(teacher)"
              >
                {{ t('scheduling.goToCalendar') }}
              </DreamButton>
            </div>

            <!-- 7-Column Availability Matrix -->
            <div class="grid grid-cols-7 gap-1 rounded-xl border border-slate-200 bg-white p-1.5">
              <div
                v-for="day in boardDays"
                :key="day.dateStr"
                class="flex flex-col items-center rounded-lg px-1 py-1 text-center"
                :class="
                  filteredTeacherSlots(teacher, day.dateStr).length > 0
                    ? 'bg-emerald-50/80 border border-emerald-200'
                    : 'bg-slate-50 border border-slate-100'
                "
              >
                <span class="text-[10px] font-bold text-slate-700">{{ day.weekdayLabel }}</span>
                <span class="text-[9px] font-mono text-slate-600">{{ day.shortLabel }}</span>
                <span
                  class="mt-0.5 text-[11px] font-bold"
                  :class="
                    filteredTeacherSlots(teacher, day.dateStr).length > 0
                      ? 'text-emerald-700'
                      : 'text-slate-600'
                  "
                >
                  {{ filteredTeacherSlots(teacher, day.dateStr).length || '—' }}
                </span>
              </div>
            </div>
          </div>
        </DreamCard>
      </div>
    </div>

    <!-- Rules Modal -->
    <DreamModal v-model:visible="rulesModalVisible" :title="t('scheduling.rulesTitle')">
      <ul class="space-y-2 text-[12px] leading-relaxed text-slate-700">
        <li class="rounded-xl border border-slate-200 bg-slate-50 p-2.5">{{ t('scheduling.rulesList.r1') }}</li>
        <li class="rounded-xl border border-slate-200 bg-slate-50 p-2.5">{{ t('scheduling.rulesList.r2') }}</li>
        <li class="rounded-xl border border-slate-200 bg-slate-50 p-2.5">{{ t('scheduling.rulesList.r3') }}</li>
      </ul>
      <template #footer>
        <DreamButton variant="primary" block @click="rulesModalVisible = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
