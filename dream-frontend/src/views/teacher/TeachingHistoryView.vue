<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamModal,
  DreamRoleBanner,
  type DreamSelectOption,
} from '../../components/ui';
import {
  listTeacherTeachingHistory,
  updateTeacherHistoryNotes,
  type TeacherHistoryFulfillmentType,
  type TeachingHistoryGroupedCard,
} from '../../api/attendance';
import { parseApiFormError } from '../../utils/apiError';

const { t } = useI18n();
const router = useRouter();

const rangeFilter = ref<string>('THIS_MONTH');
const selectedCustomMonth = ref<string>('');
const studentFilter = ref<string>('');
const fulfillmentFilter = ref<string>('ALL');

const loading = ref(false);
const loadingMore = ref(false);
const pageError = ref('');
const cards = ref<TeachingHistoryGroupedCard[]>([]);
const totalGrouped = ref(0);
const hasMore = ref(false);
const summaryStats = ref({
  normalCount: 0,
  subCoverCount: 0,
  subbedCount: 0,
});

const monthSheetVisible = ref(false);
const rulesModalVisible = ref(false);

// Notes modal state (modalError scoped locally and cleared on open)
const notesSheetVisible = ref(false);
const editingCard = ref<TeachingHistoryGroupedCard | null>(null);
const studentNoteDraft = ref('');
const processNoteDraft = ref('');
const modalError = ref('');
const savingNotes = ref(false);

const quickRangeOptions = computed(() => [
  { value: 'THIS_WEEK', label: t('m3b.teachingHistoryRangeThisWeek') },
  { value: 'LAST_WEEK', label: t('m3b.teachingHistoryRangeLastWeek') },
  { value: 'THIS_MONTH', label: t('m3b.teachingHistoryRangeThisMonth') },
  { value: 'LAST_MONTH', label: t('m3b.teachingHistoryRangeLastMonth') },
]);

const fulfillmentOptions = computed(() => [
  { value: 'ALL', label: t('m3b.teachingHistoryTypeAll') },
  { value: 'NORMAL', label: t('m3b.teachingHistoryTypeNormal') },
  { value: 'SUB_COVER', label: t('m3b.teachingHistoryTypeSubCover') },
  { value: 'SUBBED', label: t('m3b.teachingHistoryTypeSubbed') },
]);

const recent12Months = computed(() => {
  const result: string[] = [];
  const now = new Date();
  for (let i = 0; i < 12; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    result.push(ym);
  }
  return result;
});

const studentOptions = computed<DreamSelectOption[]>(() => {
  const seen = new Map<string, string>();
  for (const card of cards.value) {
    if (card.studentProfileId && !seen.has(card.studentProfileId)) {
      seen.set(card.studentProfileId, card.studentProfileId);
    }
  }
  return [
    { value: '', label: t('m3b.teachingHistoryAllStudents') },
    ...Array.from(seen.keys()).map((id) => ({
      value: id,
      label: id,
    })),
  ];
});

const activeRangeParam = computed(() => selectedCustomMonth.value || rangeFilter.value);

async function fetchHistory(reset = true): Promise<void> {
  if (reset) {
    loading.value = true;
  } else {
    loadingMore.value = true;
  }
  pageError.value = '';
  try {
    const offset = reset ? 0 : cards.value.length;
    const res = await listTeacherTeachingHistory({
      range: activeRangeParam.value,
      studentProfileId: studentFilter.value || undefined,
      fulfillmentType:
        fulfillmentFilter.value === 'ALL'
          ? undefined
          : (fulfillmentFilter.value as TeacherHistoryFulfillmentType),
      offset,
      limit: 20,
    });
    if (reset) {
      cards.value = res.items;
    } else {
      cards.value = [...cards.value, ...res.items];
    }
    totalGrouped.value = res.totalGrouped;
    hasMore.value = res.hasMore;
    summaryStats.value = res.summaryStats;
  } catch (err: unknown) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

function handleQuickRangeChange(val: string): void {
  selectedCustomMonth.value = '';
  rangeFilter.value = val;
}

function selectCustomMonth(ym: string): void {
  selectedCustomMonth.value = ym;
  monthSheetVisible.value = false;
}

function openNotesSheet(card: TeachingHistoryGroupedCard): void {
  editingCard.value = card;
  studentNoteDraft.value = card.studentNote ?? '';
  processNoteDraft.value = card.processNote ?? '';
  modalError.value = '';
  notesSheetVisible.value = true;
}

async function handleSaveNotes(): Promise<void> {
  if (!editingCard.value || !editingCard.value.isEditable) return;
  savingNotes.value = true;
  modalError.value = '';
  try {
    await updateTeacherHistoryNotes(editingCard.value.primaryTimeslotId, {
      studentNote: studentNoteDraft.value,
      processNote: processNoteDraft.value,
    });
    notesSheetVisible.value = false;
    await fetchHistory(true);
  } catch (err: unknown) {
    modalError.value = parseApiFormError(err).summary;
  } finally {
    savingNotes.value = false;
  }
}

watch([rangeFilter, selectedCustomMonth, studentFilter, fulfillmentFilter], () => {
  fetchHistory(true);
});

onMounted(() => {
  fetchHistory(true);
});
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-20">
    <DreamRoleBanner
      role="teacher"
      :title="t('m3b.teachingHistoryTitle')"
      show-back
      @back="router.back()"
    >
      <template #actions>
        <button
          type="button"
          class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-white/90 hover:bg-white/10 active:bg-white/15"
          :aria-label="t('m3b.teachingHistoryRulesTitle')"
          @click="rulesModalVisible = true"
        >
          <t-icon name="info-circle" size="18px" />
        </button>
      </template>
    </DreamRoleBanner>

    <div class="mx-auto max-w-3xl space-y-3 px-3 py-3">
      <!-- 3 Pure Count Summary Tiles (No financial figures) -->
      <div class="grid grid-cols-3 gap-2">
        <div class="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-center">
          <div class="text-[20px] font-bold text-emerald-900">{{ summaryStats.normalCount }}</div>
          <div class="text-[12px] font-semibold text-emerald-800">
            {{ t('m3b.teachingHistoryStatsNormal') }}
          </div>
        </div>
        <div class="rounded-2xl border border-purple-200 bg-purple-50/70 px-3 py-2.5 text-center">
          <div class="text-[20px] font-bold text-purple-900">{{ summaryStats.subCoverCount }}</div>
          <div class="text-[12px] font-semibold text-purple-800">
            {{ t('m3b.teachingHistoryStatsSubCover') }}
          </div>
        </div>
        <div class="rounded-2xl border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-center">
          <div class="text-[20px] font-bold text-blue-900">{{ summaryStats.subbedCount }}</div>
          <div class="text-[12px] font-semibold text-blue-800">
            {{ t('m3b.teachingHistoryStatsSubbed') }}
          </div>
        </div>
      </div>

      <!-- Filters -->
      <div class="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5">
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <DreamFilterPills
            :model-value="selectedCustomMonth ? '' : rangeFilter"
            :options="quickRangeOptions"
            size="md"
            @update:model-value="handleQuickRangeChange"
          />
          <button
            type="button"
            :class="[
              'h-8 shrink-0 whitespace-nowrap rounded-full px-3 text-[12px] transition',
              selectedCustomMonth
                ? 'bg-slate-900 font-semibold text-white'
                : 'bg-slate-100 font-medium text-slate-600 hover:bg-slate-200/80',
            ]"
            @click="monthSheetVisible = true"
          >
            {{ selectedCustomMonth || `${t('m3b.teachingHistoryMoreMonths')} ▾` }}
          </button>
        </div>

        <div class="flex items-center justify-between gap-2">
          <DreamDrawerSelect
            v-model="studentFilter"
            :options="studentOptions"
            :placeholder="t('m3b.teachingHistoryAllStudents')"
            :drawer-title="t('m3b.teachingHistorySelectStudent')"
            :subtitle="t('m3b.teachingHistorySelectStudentSub')"
            :searchable="false"
            variant="pill"
            allow-reset
          />
        </div>

        <DreamFilterPills
          v-model="fulfillmentFilter"
          :options="fulfillmentOptions"
          size="md"
        />
      </div>

      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-800"
      >
        {{ pageError }}
      </div>

      <div v-if="loading" class="space-y-2">
        <div
          v-for="idx in 3"
          :key="idx"
          class="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white"
        />
      </div>

      <div
        v-else-if="cards.length === 0"
        class="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center"
      >
        <div class="text-[14px] font-bold text-slate-900">{{ t('m3b.teachingHistoryEmpty') }}</div>
        <div class="mt-1 text-[12px] text-slate-500">{{ t('m3b.teachingHistoryEmptyDesc') }}</div>
      </div>

      <div v-else class="space-y-2.5">
        <DreamCard v-for="card in cards" :key="card.groupKey">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-[14px] font-bold text-slate-900">
                {{ card.lessonDate }} · {{ card.startSlot }} - {{ card.endSlot }}
              </div>
              <div class="mt-0.5 text-[12px] font-medium text-slate-500">
                {{ card.slotKind === 'GROUP' ? '1vN' : '1v1' }} ·
                {{ card.studentProfileId || card.classId || '—' }}
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-if="card.slotCount > 1"
                class="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
              >
                {{ t('m3b.teachingHistoryConsecutive', { n: card.slotCount }) }}
              </span>
              <span
                :class="[
                  'rounded-full px-2 py-0.5 text-[11px] font-bold',
                  card.fulfillmentType === 'SUB_COVER'
                    ? 'bg-purple-50 text-purple-800 border border-purple-200'
                    : card.fulfillmentType === 'SUBBED'
                      ? 'bg-blue-50 text-blue-800 border border-blue-200'
                      : 'bg-emerald-50 text-emerald-800 border border-emerald-200',
                ]"
              >
                {{
                  card.fulfillmentType === 'SUB_COVER'
                    ? t('m3b.teachingHistoryTypeSubCover')
                    : card.fulfillmentType === 'SUBBED'
                      ? t('m3b.teachingHistoryTypeSubbed')
                      : t('m3b.teachingHistoryTypeNormal')
                }}
              </span>
            </div>
          </div>

          <div v-if="card.isEditable" class="mt-2.5 flex justify-end">
            <button
              type="button"
              class="h-7 rounded-lg border border-indigo-200 bg-indigo-50/80 px-2.5 text-[12px] font-bold text-indigo-700 hover:bg-indigo-100/70"
              @click="openNotesSheet(card)"
            >
              {{ t('m3b.teachingHistoryEditNotes') }}
            </button>
          </div>
        </DreamCard>

        <DreamButton
          v-if="hasMore"
          variant="secondary"
          block
          :loading="loadingMore"
          @click="fetchHistory(false)"
        >
          {{ t('m3b.teachingHistoryLoadMore') }}
        </DreamButton>
        <div v-else class="py-1 text-center text-[12px] font-medium text-slate-500">
          {{ t('m3b.teachingHistoryAllLoaded', { n: totalGrouped }) }}
        </div>
      </div>
    </div>

    <!-- 12-Month Picker Sheet -->
    <DreamBottomSheet
      v-model:visible="monthSheetVisible"
      :title="t('m3b.teachingHistorySelectMonth')"
      :subtitle="t('m3b.teachingHistorySelectMonthSub')"
    >
      <div class="grid grid-cols-2 gap-2">
        <button
          v-for="ym in recent12Months"
          :key="ym"
          type="button"
          :class="[
            'flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition',
            selectedCustomMonth === ym
              ? 'border-indigo-400 bg-indigo-50 text-indigo-900 font-bold'
              : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50',
          ]"
          @click="selectCustomMonth(ym)"
        >
          <span class="text-[14px]">{{ ym }}</span>
          <t-icon v-if="selectedCustomMonth === ym" name="check" size="16px" class="text-indigo-600" />
        </button>
      </div>
      <template #footer>
        <DreamButton variant="secondary" block @click="monthSheetVisible = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamBottomSheet>

    <!-- Post-lesson Notes Sheet -->
    <DreamBottomSheet
      v-model:visible="notesSheetVisible"
      :title="t('m3b.teachingHistoryEditNotes')"
      :subtitle="t('m3b.teachingHistoryNotesSubtitle')"
      :error-message="modalError"
    >
      <div class="space-y-3">
        <div>
          <label class="block text-[12px] font-bold text-slate-700">
            {{ t('m3b.teachingHistoryStudentNote') }}
          </label>
          <textarea
            v-model="studentNoteDraft"
            rows="3"
            maxlength="2000"
            class="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[14px] text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
          />
        </div>
        <div>
          <label class="block text-[12px] font-bold text-slate-700">
            {{ t('m3b.teachingHistoryProcessNote') }}
          </label>
          <textarea
            v-model="processNoteDraft"
            rows="3"
            maxlength="2000"
            class="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[14px] text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
          />
        </div>
      </div>

      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="notesSheetVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-[2]"
            :loading="savingNotes"
            @click="handleSaveNotes"
          >
            {{ t('common.save') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Rules Modal (ⓘ) -->
    <DreamModal
      v-model:visible="rulesModalVisible"
      :title="t('m3b.teachingHistoryRulesTitle')"
    >
      <div class="space-y-2.5 text-[12px] text-slate-700">
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <div class="font-bold text-slate-900">{{ t('m3b.teachingHistoryRules.completedOnlyTitle') }}</div>
          <div class="mt-0.5 text-slate-600">{{ t('m3b.teachingHistoryRules.completedOnlyDesc') }}</div>
        </div>
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <div class="font-bold text-slate-900">{{ t('m3b.teachingHistoryRules.consecutiveTitle') }}</div>
          <div class="mt-0.5 text-slate-600">{{ t('m3b.teachingHistoryRules.consecutiveDesc') }}</div>
        </div>
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <div class="font-bold text-slate-900">{{ t('m3b.teachingHistoryRules.notesOnlyTitle') }}</div>
          <div class="mt-0.5 text-slate-600">{{ t('m3b.teachingHistoryRules.notesOnlyDesc') }}</div>
        </div>
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <div class="font-bold text-slate-900">{{ t('m3b.teachingHistoryRules.resignedTitle') }}</div>
          <div class="mt-0.5 text-slate-600">{{ t('m3b.teachingHistoryRules.resignedDesc') }}</div>
        </div>
      </div>
      <template #footer>
        <DreamButton variant="primary" block @click="rulesModalVisible = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>
