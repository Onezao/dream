<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamModal,
  type DreamSelectOption,
} from '../../components/ui';
import {
  listTeacherTeachingHistory,
  updateTeacherHistoryNotes,
  type TeacherHistoryFulfillmentType,
  type TeachingHistoryGroupedCard,
} from '../../api/attendance';
import { parseApiFormError } from '../../utils/apiError';
import {
  resolveTeachingHistoryBadge,
  type TeachingHistoryBadgeVariant,
} from '../../utils/teachingHistory';

const { t } = useI18n();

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
  exceptionCount: 0,
  billableCount: 0,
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
const privacyConfirmVisible = ref(false);
const privacyMatchedWords = ref<string[]>([]);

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
  { value: 'EXCEPTION', label: t('m3b.teachingHistoryTypeException') },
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
  const nameById = new Map<string, string | null>();
  for (const card of cards.value) {
    if (card.studentProfileId && !nameById.has(card.studentProfileId)) {
      nameById.set(card.studentProfileId, card.studentEnglishName ?? null);
    } else if (card.studentProfileId && !nameById.get(card.studentProfileId) && card.studentEnglishName) {
      nameById.set(card.studentProfileId, card.studentEnglishName);
    }
  }
  const entries = Array.from(nameById.entries());
  return [
    { value: '', label: t('m3b.teachingHistoryAllStudents') },
    ...entries.map(([id, englishName], idx) => ({
      value: id,
      label: englishName || `${t('m3b.teachingHistoryStudentFallback')} #${idx + 1}`,
    })),
  ];
});

const displayedCards = computed(() => cards.value);

const BADGE_VARIANT_CLASS: Record<TeachingHistoryBadgeVariant, string> = {
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  sky: 'border-sky-200 bg-sky-50 text-sky-800',
  slate: 'border-slate-200 bg-slate-100 text-slate-600',
};

function settlementBadgeClass(card: TeachingHistoryGroupedCard): string {
  const badge = resolveTeachingHistoryBadge(card);
  const base = 'rounded-full border px-2 py-0.5 text-[11px] font-bold';
  const interactive = badge.targetRoute
    ? ' cursor-pointer transition hover:opacity-80 active:opacity-70'
    : '';
  return `${base} ${BADGE_VARIANT_CLASS[badge.variant]}${interactive}`;
}

function settlementBadgeText(card: TeachingHistoryGroupedCard): string {
  const badge = resolveTeachingHistoryBadge(card);
  return badge.params ? t(badge.labelKey, badge.params) : t(badge.labelKey);
}

function settlementBadgeRoute(card: TeachingHistoryGroupedCard): string {
  return resolveTeachingHistoryBadge(card).targetRoute ?? '';
}

const editingCardIsGroup = computed(() => editingCard.value?.slotKind === 'GROUP');

function formatCompletedAt(val: string | null): string {
  if (!val) return '';
  const dt = new Date(val);
  if (Number.isNaN(dt.getTime())) return val.slice(0, 16).replace('T', ' ');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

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
  privacyConfirmVisible.value = false;
  privacyMatchedWords.value = [];
  notesSheetVisible.value = true;
}

async function handleSaveNotes(confirmMatchedWords?: string[]): Promise<void> {
  if (!editingCard.value || !editingCard.value.isEditable) return;
  savingNotes.value = true;
  modalError.value = '';
  try {
    await updateTeacherHistoryNotes(editingCard.value.primaryTimeslotId, {
      ...(editingCard.value.slotKind === 'ONE_ON_ONE'
        ? { studentNote: studentNoteDraft.value }
        : {}),
      processNote: processNoteDraft.value,
      ...(confirmMatchedWords && confirmMatchedWords.length > 0
        ? { confirmMatchedWords }
        : {}),
    });
    privacyConfirmVisible.value = false;
    privacyMatchedWords.value = [];
    notesSheetVisible.value = false;
    await fetchHistory(true);
  } catch (err: unknown) {
    const errData = (err as { response?: { data?: Record<string, unknown> } })?.response?.data;
    const errCode = typeof errData?.code === 'string' ? errData.code : '';
    const details =
      errData?.details && typeof errData.details === 'object'
        ? (errData.details as Record<string, unknown>)
        : errData;
    const words = Array.isArray(details?.matchedWords)
      ? details.matchedWords.filter((w): w is string => typeof w === 'string')
      : [];
    if (errCode === 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED' && words.length > 0) {
      privacyMatchedWords.value = words;
      privacyConfirmVisible.value = true;
      return;
    }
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
  <div class="min-h-screen bg-white pb-6">
    <div class="mx-auto max-w-3xl space-y-3 px-3 py-3">
      <!-- Rules Info Bar -->
      <div class="flex items-center justify-between px-1">
        <span class="text-[12px] font-semibold text-slate-600">
          {{ t('m3b.teachingHistoryTitle') }}
        </span>
        <button
          type="button"
          class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 active:bg-slate-200"
          :aria-label="t('m3b.teachingHistoryRulesTitle')"
          @click="rulesModalVisible = true"
        >
          <t-icon name="info-circle" size="18px" />
        </button>
      </div>

      <!-- 3 Pure Count Summary Tiles (No financial figures) -->
      <div class="grid grid-cols-3 gap-2">
        <div class="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 text-center">
          <div class="flex items-center justify-center gap-1 text-emerald-700">
            <t-icon name="check-circle" size="14px" />
            <span class="text-[11px] font-semibold">{{ t('m3b.teachingHistoryStatsNormal') }}</span>
          </div>
          <div class="mt-0.5 flex items-baseline justify-center gap-1">
            <span class="text-[20px] font-bold text-emerald-900">{{ summaryStats.billableCount }}</span>
            <span class="text-[11px] font-medium text-emerald-800">{{ t('m3b.teachingHistoryUnit') }}</span>
          </div>
        </div>
        <div class="rounded-2xl border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-center">
          <div class="flex items-center justify-center gap-1 text-blue-700">
            <t-icon name="swap" size="14px" />
            <span class="text-[11px] font-semibold">{{ t('m3b.teachingHistoryStatsSubbed') }}</span>
          </div>
          <div class="mt-0.5 flex items-baseline justify-center gap-1">
            <span class="text-[20px] font-bold text-blue-900">{{ summaryStats.subbedCount }}</span>
            <span class="text-[11px] font-medium text-blue-800">{{ t('m3b.teachingHistoryUnit') }}</span>
          </div>
        </div>
        <div class="rounded-2xl border border-rose-200 bg-rose-50/70 px-3 py-2.5 text-center">
          <div class="flex items-center justify-center gap-1 text-rose-700">
            <t-icon name="error-circle" size="14px" />
            <span class="text-[11px] font-semibold">{{ t('m3b.teachingHistoryStatsException') }}</span>
          </div>
          <div class="mt-0.5 flex items-baseline justify-center gap-1">
            <span class="text-[20px] font-bold text-rose-900">{{ summaryStats.exceptionCount }}</span>
            <span class="text-[11px] font-medium text-rose-800">{{ t('m3b.teachingHistoryUnit') }}</span>
          </div>
        </div>
      </div>

      <!-- Filters -->
      <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
        <div class="flex flex-wrap items-center gap-1.5">
          <DreamFilterPills
            :model-value="selectedCustomMonth ? '' : rangeFilter"
            :options="quickRangeOptions"
            size="md"
            :wrap="true"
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
          wrap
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
        v-else-if="displayedCards.length === 0"
        class="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-5 py-8 text-center"
      >
        <div class="text-[14px] font-bold text-slate-900">{{ t('m3b.teachingHistoryEmpty') }}</div>
        <div class="mt-1 text-[12px] text-slate-600">{{ t('m3b.teachingHistoryEmptyDesc') }}</div>
      </div>

      <div v-else class="space-y-2.5">
        <DreamCard v-for="card in displayedCards" :key="card.groupKey" variant="neutral">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-[14px] font-bold text-slate-900">
                {{ card.lessonDate }} · {{ card.startSlot }} - {{ card.endSlot }}
              </div>
              <div class="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-slate-600">
                <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                  {{ card.slotKind === 'GROUP' ? t('m3b.teachingHistoryCourseGroup') : t('m3b.teachingHistoryCourse1v1') }}
                </span>
                <span>
                  {{
                    card.slotKind === 'GROUP'
                      ? (card.className || t('m3b.teachingHistoryGroupFallback'))
                      : (card.studentEnglishName || t('m3b.teachingHistoryStudentFallback'))
                  }}
                </span>
                <span v-if="card.completedAt" class="text-[11px] text-slate-600">
                  · {{ t('m3b.teachingHistoryCompletedAt', { time: formatCompletedAt(card.completedAt) }) }}
                </span>
              </div>
            </div>
            <div class="flex flex-wrap items-center justify-end gap-1.5">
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
                      : card.fulfillmentType === 'EXCEPTION'
                        ? 'bg-rose-50 text-rose-800 border border-rose-200'
                        : 'bg-emerald-50 text-emerald-800 border border-emerald-200',
                ]"
              >
                {{
                  card.fulfillmentType === 'SUB_COVER'
                    ? t('m3b.teachingHistoryTypeSubCover')
                    : card.fulfillmentType === 'SUBBED'
                      ? t('m3b.teachingHistoryTypeSubbed')
                      : card.fulfillmentType === 'EXCEPTION'
                        ? t('m3b.teachingHistoryTypeException')
                        : t('m3b.teachingHistoryTypeNormal')
                }}
              </span>
              <RouterLink
                v-if="settlementBadgeRoute(card)"
                :to="settlementBadgeRoute(card)"
                :class="settlementBadgeClass(card)"
              >
                {{ settlementBadgeText(card) }}
              </RouterLink>
              <span v-else :class="settlementBadgeClass(card)">
                {{ settlementBadgeText(card) }}
              </span>
            </div>
          </div>

          <!-- Clickable Student (1v1 only) / Process Note Rows -->
          <button
            type="button"
            class="mt-2.5 w-full space-y-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left transition hover:bg-slate-50"
            @click="openNotesSheet(card)"
          >
            <div class="flex items-center justify-between text-[12px]">
              <span class="font-bold text-slate-700">
                {{ card.slotKind === 'GROUP' ? t('m3b.teachingHistoryProcessNote') : t('m3b.teachingHistoryStudentNote') }}
              </span>
              <span class="font-semibold text-indigo-600">
                {{ card.isEditable ? t('m3b.teachingHistoryEditNotes') : t('m3b.teachingHistoryViewNotes') }}
              </span>
            </div>
            <template v-if="card.slotKind === 'ONE_ON_ONE'">
              <div class="truncate text-[12px] text-slate-600">
                {{ card.studentNote || '—' }}
              </div>
              <div class="pt-0.5 text-[12px] font-bold text-slate-700">
                {{ t('m3b.teachingHistoryProcessNote') }}
              </div>
            </template>
            <div class="truncate text-[12px] text-slate-600">
              {{ card.processNote || '—' }}
            </div>
          </button>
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
      :title="editingCard?.isEditable ? t('m3b.teachingHistoryEditNotes') : t('m3b.teachingHistoryViewNotes')"
      :subtitle="t('m3b.teachingHistoryNotesSubtitle')"
      :error-message="modalError"
    >
      <div class="space-y-3">
        <div v-if="!editingCardIsGroup">
          <div class="flex items-center justify-between">
            <label class="block text-[12px] font-bold text-slate-700">
              {{ t('m3b.teachingHistoryStudentNote') }}
            </label>
            <span class="text-[11px] font-medium text-slate-600">{{ studentNoteDraft.length }} / 3000</span>
          </div>
          <textarea
            v-model="studentNoteDraft"
            rows="3"
            maxlength="3000"
            :readonly="!editingCard?.isEditable"
            class="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[16px] text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
          />
        </div>
        <div>
          <div class="flex items-center justify-between">
            <label class="block text-[12px] font-bold text-slate-700">
              {{ t('m3b.teachingHistoryProcessNote') }}
            </label>
            <span class="text-[11px] font-medium text-slate-600">{{ processNoteDraft.length }} / 3000</span>
          </div>
          <textarea
            v-model="processNoteDraft"
            rows="3"
            maxlength="3000"
            :readonly="!editingCard?.isEditable"
            class="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[16px] text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
          />
        </div>
      </div>

      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="notesSheetVisible = false">
            {{ editingCard?.isEditable ? t('common.cancel') : t('common.close') }}
          </DreamButton>
          <DreamButton
            v-if="editingCard?.isEditable"
            variant="primary"
            class="flex-[2]"
            :loading="savingNotes"
            @click="handleSaveNotes()"
          >
            {{ t('common.save') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Group Process Note Privacy Confirmation Modal -->
    <DreamModal
      v-model:visible="privacyConfirmVisible"
      :title="t('m3b.teachingHistoryPrivacyConfirmTitle')"
      variant="warning"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('m3b.teachingHistoryPrivacyConfirmDesc', { words: privacyMatchedWords.join(', ') }) }}
      </p>
      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="privacyConfirmVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="savingNotes"
            @click="handleSaveNotes(privacyMatchedWords)"
          >
            {{ t('m3b.teachingHistoryPrivacyConfirmBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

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
        <div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <div class="font-bold text-slate-900">{{ t('m3b.teachingHistoryRules.exceptionTitle') }}</div>
          <div class="mt-0.5 text-slate-600">{{ t('m3b.teachingHistoryRules.exceptionDesc') }}</div>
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
