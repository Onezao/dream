<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('scheduling.contextSheetTitle')"
    @update:visible="emit('update:visible', $event)"
  >
    <p class="text-[12px] font-medium leading-relaxed text-slate-600">
      {{ t('scheduling.contextSheetHelper') }}
    </p>

    <div class="relative mt-2">
      <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">
        <t-icon name="search" size="16px" />
      </span>
      <input
        v-model="searchQuery"
        type="search"
        inputmode="search"
        autocomplete="off"
        data-testid="context-search-input"
        :placeholder="searchPlaceholder"
        :aria-label="t('scheduling.contextSearchAriaLabel')"
        class="h-11 w-full rounded-xl border border-slate-300 bg-slate-50/70 pl-9 pr-3 text-[13px] font-medium text-slate-900 outline-none transition placeholder:text-slate-500 focus:border-indigo-400 focus:bg-white"
      />
      <span
        v-if="searchLoading"
        class="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-slate-500"
      >
        {{ t('common.loading') }}
      </span>
    </div>

    <div v-if="showLetterIndex" class="mt-2">
      <button
        type="button"
        data-testid="letter-index-toggle"
        class="flex h-7 items-center gap-1 rounded-full border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 transition hover:bg-slate-50"
        :aria-expanded="letterIndexOpen"
        @click="letterIndexOpen = !letterIndexOpen"
      >
        <span aria-hidden="true">🔤</span>
        <span>{{ t('scheduling.letterIndexLabel') }}</span>
        <span aria-hidden="true">{{ letterIndexOpen ? '▴' : '▾' }}</span>
      </button>
      <div v-if="letterIndexOpen" class="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button"
          data-testid="letter-chip-all"
          :class="[
            'h-7 rounded-full px-2.5 text-[12px] font-semibold transition',
            effectiveLetter === 'all'
              ? 'bg-slate-900 text-white'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
          ]"
          @click="selectedLetter = 'all'"
        >
          {{ t('scheduling.letterAll') }}
        </button>
        <button
          v-for="letter in letters"
          :key="letter"
          type="button"
          :data-testid="`letter-chip-${letter}`"
          :class="[
            'h-7 w-7 rounded-full px-2 text-[12px] font-semibold transition',
            effectiveLetter === letter
              ? 'bg-slate-900 text-white'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
          ]"
          @click="selectedLetter = letter"
        >
          {{ letter }}
        </button>
      </div>
    </div>

    <div class="mt-2 grid grid-cols-1 gap-2">
      <button
        v-for="student in visibleStudents"
        :key="student.id"
        type="button"
        :data-testid="`context-student-${student.id}`"
        :class="[
          'flex min-h-[44px] w-full items-center gap-2 rounded-xl border p-2.5 text-left transition active:scale-[0.99]',
          selectedKind === 'STUDENT' && selectedId === student.id
            ? 'border-indigo-300 bg-indigo-50/60'
            : 'border-slate-300 bg-slate-50/70 hover:bg-slate-100',
        ]"
        @click="emit('select-student', student)"
      >
        <span
          class="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-indigo-100 bg-white text-[14px] font-bold text-indigo-700"
        >
          {{ student.nickname.trim().slice(0, 1).toUpperCase() || 'S' }}
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[14px] font-bold text-slate-900">
            {{ student.nickname }}
          </span>
          <span class="mt-0.5 block truncate text-[12px] font-medium text-slate-600">
            {{
              t('scheduling.contextTierLine', {
                summary: formatTierText(student.tiersByPrice),
              })
            }}
          </span>
        </span>
        <span
          v-if="selectedKind === 'STUDENT' && selectedId === student.id"
          class="shrink-0 text-[12px] font-bold text-indigo-600"
        >
          {{ t('scheduling.selectedTag') }}
        </span>
      </button>

      <p
        v-if="visibleStudents.length === 0"
        class="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3 py-4 text-center text-[12px] font-medium text-slate-500"
      >
        {{ t('scheduling.noMatchedStudents') }}
      </p>
    </div>

    <template v-if="role !== 'parent' && classes.length > 0">
      <p class="mt-3 text-[12px] font-semibold text-slate-600">
        {{ t('scheduling.groupClassSection') }}
      </p>
      <div class="mt-1 grid grid-cols-1 gap-2">
        <button
          v-for="cls in classes"
          :key="cls.id"
          type="button"
          :data-testid="`context-class-${cls.id}`"
          :class="[
            'flex min-h-[44px] w-full items-center gap-2 rounded-xl border p-2.5 text-left transition active:scale-[0.99]',
            selectedKind === 'CLASS' && selectedId === cls.id
              ? 'border-indigo-300 bg-indigo-50/60'
              : 'border-slate-300 bg-slate-50/70 hover:bg-slate-100',
          ]"
          @click="emit('select-class', cls)"
        >
          <span
            class="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-emerald-200 bg-white text-[14px] font-bold text-emerald-800"
          >
            {{ (cls.shortName || cls.name).slice(0, 1).toUpperCase() }}
          </span>
          <span class="min-w-0 flex-1">
            <span class="flex min-w-0 items-center gap-1.5">
              <span class="truncate text-[14px] font-bold text-slate-900">
                {{ cls.name }}
              </span>
              <span
                v-if="cls.shortName"
                class="shrink-0 rounded bg-slate-100 px-1 py-0.5 text-[11px] font-bold leading-none text-slate-700"
              >
                {{ cls.shortName }}
              </span>
              <span
                v-if="!cls.teacherProfileId"
                class="shrink-0 rounded border border-amber-300 bg-amber-50 px-1 py-0.5 text-[11px] font-bold leading-none text-amber-900"
              >
                {{ t('scheduling.leadTeacherPending') }}
              </span>
            </span>
            <span class="mt-0.5 block truncate text-[12px] font-medium text-slate-600">
              {{ t('scheduling.availableLessonsCount', { count: cls.unscheduledCount }) }} ·
              {{
                cls.teacherDisplayName
                  ? t('scheduling.leadTeacherWithName', { name: cls.teacherDisplayName })
                  : t('scheduling.leadTeacherPending')
              }}
            </span>
          </span>
          <span
            v-if="selectedKind === 'CLASS' && selectedId === cls.id"
            class="shrink-0 text-[12px] font-bold text-indigo-600"
          >
            {{ t('scheduling.selectedTag') }}
          </span>
        </button>
      </div>
    </template>

    <button
      v-if="role !== 'parent'"
      type="button"
      data-testid="context-create-trial-btn"
      class="mt-3 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-300 bg-indigo-50 text-[14px] font-bold text-indigo-700 transition hover:bg-indigo-100"
      @click="emit('create-trial-student')"
    >
      <span>{{ t('quickTrial.createTrialEntryBtn') }}</span>
    </button>

    <button
      type="button"
      data-testid="context-clear-btn"
      class="mt-3 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white text-[14px] font-semibold text-slate-800 transition hover:bg-slate-50"
      @click="emit('clear-context')"
    >
      <t-icon name="search" size="16px" />
      <span>{{ t('scheduling.onlyBrowseAvailability') }}</span>
    </button>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { DreamBottomSheet } from '../ui';
import type {
  AvailabilityContextClassDto,
  AvailabilityContextStudentDto,
} from '../../api/scheduling';
import {
  computeStudentLetters,
  formatStudentTierSummary,
  resolveUiLocale,
  shouldShowStudentLetterIndex,
} from '../../utils/availabilityBoard';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    role: 'admin' | 'monitor' | 'parent';
    students: AvailabilityContextStudentDto[];
    classes: AvailabilityContextClassDto[];
    selectedKind: 'NONE' | 'STUDENT' | 'CLASS';
    selectedId: string;
    searchLoading?: boolean;
  }>(),
  {
    searchLoading: false,
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  'select-student': [student: AvailabilityContextStudentDto];
  'select-class': [cls: AvailabilityContextClassDto];
  'clear-context': [];
  'create-trial-student': [];
  'search-query': [query: string];
}>();

const { t, locale } = useI18n();

const searchQuery = ref('');
const selectedLetter = ref('all');
const letterIndexOpen = ref(false);
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function clearDebounce(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

watch(
  () => props.visible,
  () => {
    clearDebounce();
    searchQuery.value = '';
    selectedLetter.value = 'all';
    letterIndexOpen.value = false;
  }
);

watch(searchQuery, (nextVal) => {
  clearDebounce();
  const trimmed = nextVal.trim();
  if (props.role === 'monitor') {
    if (trimmed.length >= 3) {
      debounceTimer = setTimeout(() => {
        emit('search-query', trimmed);
      }, 300);
    } else {
      emit('search-query', '');
    }
  }
});

onUnmounted(() => {
  clearDebounce();
});

const searchPlaceholder = computed(() =>
  props.role === 'monitor'
    ? t('scheduling.contextSearchPlaceholderMonitor')
    : t('scheduling.contextSearchPlaceholderDefault')
);

const searchedStudents = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return props.students;
  return props.students.filter((student) => student.nickname.toLowerCase().includes(q));
});

const showLetterIndex = computed(() => shouldShowStudentLetterIndex(searchedStudents.value));

const letters = computed(() => computeStudentLetters(searchedStudents.value));

const effectiveLetter = computed(() =>
  showLetterIndex.value && letters.value.includes(selectedLetter.value)
    ? selectedLetter.value
    : 'all'
);

const visibleStudents = computed(() => {
  const base =
    effectiveLetter.value === 'all'
      ? [...searchedStudents.value]
      : searchedStudents.value.filter(
          (student) => student.nickname.trim().charAt(0).toUpperCase() === effectiveLetter.value
        );
  const shouldSortAZ = searchQuery.value.trim() !== '' || effectiveLetter.value !== 'all';
  if (shouldSortAZ) {
    base.sort((a, b) => a.nickname.localeCompare(b.nickname));
  }
  return base;
});

function formatTierText(tiersByPrice: Record<string, number>): string {
  const hasAny = Object.values(tiersByPrice).some((count) => count > 0);
  if (!hasAny) return t('scheduling.noUnscheduledLessons');
  return formatStudentTierSummary(tiersByPrice, resolveUiLocale(locale.value));
}
</script>
