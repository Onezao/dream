<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<!-- dream-ui-allow: group-class-teal -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { TodayDispatchCellDto } from '../../api/calendar';
import {
  addMinutesToHm,
  hmToMinutes,
  type DispatchCompareState,
  type DispatchGridColumn,
} from '../../utils/todayDispatch';
import { isExpiredNoLessonSlot, resolveEffectiveEmptyColor } from '../../utils/slotExpiry';
import {
  formatGroupGridFullLabel,
  getTeacherCellNameClasses,
} from '../../utils/scheduleNameDisplay';
import { DreamButton } from '../ui';
import { formatPriceTierIconOnly } from '../../utils/priceTierDisplay';

const props = defineProps<{
  visibleTimeSlots: string[];
  columns: DispatchGridColumn[];
  dayOffset: number;
  currentUtc8Hm: string;
  serverNowMs?: number;
  onlyAnomaly: boolean;
  hasKeyword: boolean;
  compareState: DispatchCompareState | null;
  gridMoveState: {
    teacherId: string;
    timeslotIds: string[];
    isGroup: boolean;
    count: number;
    targetSlots: Set<string>;
  } | null;
}>();

const emit = defineEmits<{
  cellClick: [column: DispatchGridColumn, cell: TodayDispatchCellDto];
  freeCellClick: [column: DispatchGridColumn, cell: TodayDispatchCellDto];
  comparePickCandidate: [teacherId: string];
  gridMoveTargetClick: [slotStartAt: string];
  viewAll: [];
  clearSearch: [];
}>();

const { t } = useI18n();
const gridRootRef = ref<HTMLElement | null>(null);
const hasCompareColumns = computed(() => props.columns.some((c) => Boolean(c.compareMeta)));

function effectiveCellColor(cell: TodayDispatchCellDto): TodayDispatchCellDto['color'] {
  if (typeof props.serverNowMs !== 'number' || !Number.isFinite(props.serverNowMs)) {
    return cell.color;
  }
  return resolveEffectiveEmptyColor(
    cell.color,
    cell.lessonDate,
    cell.slotStartAt,
    props.serverNowMs,
    Boolean(cell.timeslotId)
  );
}

function isPastSlot(slotStartAt: string): boolean {
  if (props.dayOffset !== 0) return false;
  return hmToMinutes(slotStartAt) + 30 <= hmToMinutes(props.currentUtc8Hm);
}

function isExpiredEmptyCell(cell: TodayDispatchCellDto): boolean {
  if (Boolean(cell.timeslotId)) return false;
  if (
    cell.color === 'RENEWAL_HOLD' ||
    cell.color === 'PRE_SCHEDULE_FIXED_HOLD' ||
    cell.color === 'PRE_SCHEDULE_TEMP_HOLD'
  ) {
    return false;
  }
  if (typeof props.serverNowMs === 'number' && Number.isFinite(props.serverNowMs)) {
    return isExpiredNoLessonSlot(cell, props.serverNowMs);
  }
  return props.dayOffset < 0 || isPastSlot(cell.slotStartAt);
}

function isNowInSlot(slotStartAt: string): boolean {
  if (props.dayOffset !== 0) return false;
  const nowMin = hmToMinutes(props.currentUtc8Hm);
  const startMin = hmToMinutes(slotStartAt);
  return nowMin >= startMin && nowMin < startMin + 30;
}

function isNowInSecondHalf(slotStartAt: string): boolean {
  const nextSlot = addMinutesToHm(slotStartAt, 30);
  return nextSlot ? isNowInSlot(nextSlot) : false;
}

function isGridMoveHighlight(col: DispatchGridColumn, slotStartAt: string): boolean {
  return Boolean(
    props.gridMoveState &&
      col.kind === 'TEACHER' &&
      col.teacherId === props.gridMoveState.teacherId &&
      props.gridMoveState.targetSlots.has(slotStartAt)
  );
}

function isCompareCandidateSlot(col: DispatchGridColumn, slotStartAt: string): boolean {
  return Boolean(
    props.compareState &&
      col.compareMeta &&
      props.compareState.consecutiveSlots.includes(slotStartAt)
  );
}

function cellButtonClasses(col: DispatchGridColumn, cell: TodayDispatchCellDto): string {
  if (cell.spanRows === 2) {
    if (cell.color === 'RED_LEAVE_PENDING') {
      return 'border-rose-300 bg-rose-50 text-rose-800';
    }
    if (cell.color === 'PURPLE_SUB_COVER' || cell.color === 'BLUE_SUBBED') {
      return 'border-purple-300 bg-purple-50 text-purple-900';
    }
    if (cell.color === 'RENEWAL_HOLD') {
      return 'border-dashed border-teal-400 bg-teal-50/70 text-teal-800';
    }
    return 'border-2 border-teal-400 bg-teal-50 text-teal-950';
  }

  if (isGridMoveHighlight(col, cell.slotStartAt)) {
    return isExpiredEmptyCell(cell)
      ? 'border-2 border-indigo-500 bg-indigo-50 text-indigo-800'
      : 'border-2 border-indigo-500 bg-indigo-50 text-indigo-800 hover:bg-indigo-100';
  }

  switch (effectiveCellColor(cell)) {
    case 'ORANGE_FIXED':
      return 'border-orange-400 bg-orange-100 text-orange-950';
    case 'YELLOW_TEMP':
      return 'border-yellow-300 bg-yellow-50 text-yellow-900';
    case 'RED_LEAVE_PENDING':
      return 'border-rose-300 bg-rose-50 text-rose-700';
    case 'PURPLE_SUB_COVER':
      return 'border-purple-300 bg-purple-50 text-purple-900';
    case 'BLUE_SUBBED':
      return 'border-blue-300 bg-blue-50 text-blue-900';
    case 'RED_LEAVE':
      return 'border-rose-300 bg-rose-50 text-rose-700';
    case 'GRAY_LOCKED':
      return 'border-slate-200 bg-slate-100 text-slate-600';
    case 'GRAY_EXPIRED':
      return 'border-slate-200 bg-slate-100 text-slate-600';
    case 'GREEN_OPEN':
      return isExpiredEmptyCell(cell)
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
        : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100';
    case 'RENEWAL_HOLD':
    case 'PRE_SCHEDULE_FIXED_HOLD':
      return 'border-dashed border-orange-400 bg-orange-50/70 text-orange-800';
    case 'PRE_SCHEDULE_TEMP_HOLD':
      return 'border-dashed border-yellow-400 bg-yellow-50/80 text-yellow-900';
    case 'TEAL_GROUP':
      return 'border-2 border-teal-400 bg-teal-50 text-teal-950';
    case 'GRAY_OFF':
    default:
      return 'border-slate-200 bg-slate-100 text-slate-500 cursor-default';
  }
}

function oneOnOneCellText(col: DispatchGridColumn, cell: TodayDispatchCellDto): string {
  if (isGridMoveHighlight(col, cell.slotStartAt)) {
    return t('dispatch.gridMoveTargetCell');
  }
  switch (effectiveCellColor(cell)) {
    case 'ORANGE_FIXED':
    case 'YELLOW_TEMP':
      return col.kind === 'TEACHER'
        ? cell.studentNickname?.trim() || t('dispatch.studentFallback')
        : (cell.currentTeacherName || cell.originalTeacherName)?.trim() ||
            t('dispatch.teacherFallback');
    case 'RED_LEAVE_PENDING':
      return t('dispatch.cellPendingSub');
    case 'PURPLE_SUB_COVER':
      return col.kind === 'TEACHER'
        ? cell.studentNickname?.trim() || t('dispatch.cellSubCover')
        : cell.currentTeacherName?.trim() || t('dispatch.cellSubCover');
    case 'BLUE_SUBBED':
      return col.kind === 'TEACHER'
        ? cell.studentNickname?.trim() || t('dispatch.cellSubCover')
        : (cell.currentTeacherName || cell.originalTeacherName)?.trim() ||
            t('dispatch.cellSubCover');
    case 'RED_LEAVE':
      return t('dispatch.cellLeaveFree');
    case 'GRAY_LOCKED':
      return t('calendar.cell.closed');
    case 'GRAY_EXPIRED':
      return t('calendar.cell.expired');
    case 'GREEN_OPEN':
      return t('dispatch.cellOpen');
    case 'RENEWAL_HOLD':
      return col.kind === 'TEACHER'
        ? cell.studentNickname?.trim() || t('dispatch.cellHold')
        : (cell.currentTeacherName || cell.originalTeacherName)?.trim() ||
            t('dispatch.cellHold');
    case 'PRE_SCHEDULE_FIXED_HOLD':
    case 'PRE_SCHEDULE_TEMP_HOLD':
      return cell.studentNickname?.trim() || t('dispatch.cellHold');
    default:
      return '';
  }
}

function oneOnOneCornerBadge(cell: TodayDispatchCellDto): string {
  const color = effectiveCellColor(cell);
  if (
    color === 'RENEWAL_HOLD' ||
    color === 'PRE_SCHEDULE_FIXED_HOLD' ||
    color === 'PRE_SCHEDULE_TEMP_HOLD'
  ) {
    return t('calendar.badges.hold');
  }
  if (color === 'PURPLE_SUB_COVER' || color === 'BLUE_SUBBED') {
    return t('calendar.badges.sub');
  }
  return '';
}

function oneOnOneNameClasses(col: DispatchGridColumn, cell: TodayDispatchCellDto): string {
  if (col.kind !== 'TEACHER') {
    const teacherName = cell.currentTeacherName || cell.originalTeacherName;
    if (teacherName) return getTeacherCellNameClasses(teacherName);
  }
  return 'text-[10px] leading-none overflow-hidden whitespace-nowrap text-clip';
}

function groupDisplayText(cell: TodayDispatchCellDto): string {
  if (!cell.isCrossGroupMasked && cell.className) return cell.className;
  const raw = cell.classShortName || '';
  if (raw.startsWith('[G]')) return raw.slice(3).trim();
  return raw || t('dispatch.groupFallback');
}

function groupCodeText(cell: TodayDispatchCellDto): string {
  const raw = cell.classShortName || '';
  if (raw.startsWith('[G]')) return raw.slice(3).trim();
  return raw || t('dispatch.groupFallback');
}

function isInteractiveCell(col: DispatchGridColumn, cell: TodayDispatchCellDto): boolean {
  const color = effectiveCellColor(cell);
  if (color === 'GRAY_EXPIRED') return true;
  if (col.kind === 'TEACHER' && isExpiredEmptyCell(cell)) return true;
  if (isGridMoveHighlight(col, cell.slotStartAt)) return true;
  if (isCompareCandidateSlot(col, cell.slotStartAt)) return true;
  if (cell.timeslotId) return true;
  if (
    color === 'RENEWAL_HOLD' ||
    color === 'PRE_SCHEDULE_FIXED_HOLD' ||
    color === 'PRE_SCHEDULE_TEMP_HOLD'
  ) {
    return true;
  }
  if (
    col.kind === 'TEACHER' &&
    (color === 'GREEN_OPEN' || color === 'RED_LEAVE' || color === 'GRAY_LOCKED')
  ) {
    return true;
  }
  return false;
}

function handleCellClick(col: DispatchGridColumn, cell: TodayDispatchCellDto): void {
  const color = effectiveCellColor(cell);
  if (color === 'GRAY_EXPIRED') {
    emit('freeCellClick', col, { ...cell, color: 'GRAY_EXPIRED' });
    return;
  }
  if (col.kind === 'TEACHER' && isExpiredEmptyCell(cell)) {
    emit('freeCellClick', col, cell);
    return;
  }
  if (isGridMoveHighlight(col, cell.slotStartAt)) {
    emit('gridMoveTargetClick', cell.slotStartAt);
    return;
  }
  if (isCompareCandidateSlot(col, cell.slotStartAt) && col.teacherId) {
    emit('comparePickCandidate', col.teacherId);
    return;
  }
  if (
    cell.timeslotId ||
    color === 'RENEWAL_HOLD' ||
    color === 'PRE_SCHEDULE_FIXED_HOLD' ||
    color === 'PRE_SCHEDULE_TEMP_HOLD'
  ) {
    emit('cellClick', col, cell);
    return;
  }
  if (
    col.kind === 'TEACHER' &&
    (color === 'GREEN_OPEN' || color === 'RED_LEAVE' || color === 'GRAY_LOCKED')
  ) {
    emit('freeCellClick', col, cell);
  }
}

function formatCompareTierText(col: DispatchGridColumn): string {
  const meta = col.compareMeta;
  if (!meta) return '';
  const taughtText = meta.hasTaughtBefore
    ? t('dispatch.compareTaught')
    : t('dispatch.compareNotTaught');
  const tierText =
    meta.priceTierPoints !== null
      ? formatPriceTierIconOnly(meta.priceTierPoints)
      : t('dispatch.compareTierUnset');
  return `${taughtText} · ${tierText}`;
}

function buildCellAriaLabel(col: DispatchGridColumn, cell: TodayDispatchCellDto): string {
  if (cell.spanRows === 2) {
    return `${groupCodeText(cell)} ${cell.slotStartAt} ${t('dispatch.slotKinds.GROUP')}`;
  }
  return `${col.title} ${cell.slotStartAt} ${oneOnOneCellText(col, cell) || t('calendar.colors.GRAY_OFF')}`;
}

function scrollToCurrentAnchor(): void {
  if (props.dayOffset !== 0 || props.visibleTimeSlots.length === 0) return;
  const slots = props.visibleTimeSlots;
  const nowMin = hmToMinutes(props.currentUtc8Hm);
  let activeIdx = slots.findIndex((s) => {
    const start = hmToMinutes(s);
    return nowMin >= start && nowMin < start + 30;
  });
  if (activeIdx === -1) {
    activeIdx = slots.findIndex((s) => hmToMinutes(s) >= nowMin);
  }
  if (activeIdx === -1) {
    activeIdx = slots.length - 1;
  }
  const targetIdx = Math.max(0, activeIdx - 2);
  const targetSlot = slots[targetIdx];
  const root = gridRootRef.value;
  if (!root || !targetSlot) return;
  const targetRow = root.querySelector(`[data-day-slot="${targetSlot}"]`) as HTMLElement | null;
  if (targetRow && typeof targetRow.scrollIntoView === 'function') {
    targetRow.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}

watch(
  () => [props.dayOffset, props.visibleTimeSlots.join(',')],
  () => {
    if (props.dayOffset === 0 && props.visibleTimeSlots.length > 0) {
      void nextTick(() => {
        scrollToCurrentAnchor();
      });
    }
  },
  { immediate: true }
);

defineExpose({
  scrollToCurrentAnchor,
});
</script>

<template>
  <div ref="gridRootRef" class="space-y-2">
    <!-- Empty States (3-tier mutually exclusive priority: search > anomaly > normal browse) -->
    <div
      v-if="hasKeyword && columns.length === 0"
      data-testid="dispatch-empty-search"
      class="rounded-xl border border-slate-300 bg-slate-50/70 px-4 py-6 text-center"
    >
      <p class="text-[14px] font-bold text-slate-900">
        {{ t('dispatch.emptySearch') }}
      </p>
      <div class="mt-3 flex justify-center">
        <DreamButton variant="secondary" @click="emit('clearSearch')">
          {{ t('dispatch.clearSearchBtn') }}
        </DreamButton>
      </div>
    </div>

    <div
      v-else-if="onlyAnomaly && columns.length === 0"
      data-testid="dispatch-empty-anomaly"
      class="rounded-xl border border-slate-300 bg-slate-50/70 px-4 py-6 text-center"
    >
      <p class="text-[14px] font-bold text-slate-900">
        {{ dayOffset === 0 ? t('dispatch.emptyAnomalyToday') : t('dispatch.emptyAnomalyDay') }}
      </p>
      <div class="mt-3 flex justify-center">
        <DreamButton variant="secondary" @click="emit('viewAll')">
          {{ t('dispatch.viewAllBtn') }}
        </DreamButton>
      </div>
    </div>

    <div
      v-else-if="columns.length === 0"
      data-testid="dispatch-empty-normal"
      class="rounded-xl border border-slate-300 bg-slate-50/70 px-4 py-6 text-center"
    >
      <p class="text-[14px] font-bold text-slate-900">
        {{ t('dispatch.emptyNormalBrowse') }}
      </p>
    </div>

    <!-- Multi-Column Excel Grid -->
    <template v-else>
      <section
        class="overflow-hidden rounded-xl border border-slate-200/80 bg-white"
        :aria-label="t('dispatch.gridAriaLabel')"
      >
        <div class="overflow-x-auto overscroll-x-contain">
          <div class="flex min-w-max">
            <!-- Sticky Left Time Axis -->
            <div class="sticky left-0 z-20 w-10 shrink-0 border-r border-slate-200 bg-white">
              <div
                :class="[
                  'flex items-center justify-center border-b border-slate-200 bg-slate-50 font-mono text-[12px] font-semibold text-slate-500',
                  hasCompareColumns ? 'h-14' : 'h-12',
                ]"
              >
                {{ t('dispatch.timeColHeader') }}
              </div>
              <div
                v-for="slot in visibleTimeSlots"
                :key="`axis-${slot}`"
                :data-day-slot="slot"
                :class="[
                  'relative flex h-7 items-center justify-center border-b border-slate-100 font-mono text-[12px] font-medium',
                  isPastSlot(slot) ? 'text-slate-500 opacity-60' : 'text-slate-600',
                ]"
              >
                {{ slot }}
                <span
                  v-if="isNowInSlot(slot)"
                  data-testid="dispatch-now-dot"
                  class="absolute right-0 top-[24px] h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-rose-600"
                />
              </div>
            </div>

            <!-- Scrollable Columns -->
            <div class="flex">
              <div
                v-for="col in columns"
                :key="`${col.kind}-${col.key}`"
                :data-testid="`dispatch-col-${col.key}`"
                :class="[
                  col.compareMeta ? 'w-[96px]' : 'w-[68px] sm:w-[88px] lg:w-[116px]',
                  'shrink-0 border-r border-slate-200 last:border-r-0',
                ]"
              >
                <!-- Column Header -->
                <div
                  :title="col.title"
                  :class="[
                    'flex flex-col justify-center border-b border-slate-200 bg-slate-50 px-1',
                    hasCompareColumns ? 'h-14' : 'h-12',
                  ]"
                >
                  <div class="flex items-center gap-0.5">
                    <span
                      v-if="col.isClass"
                      class="shrink-0 rounded bg-teal-600 px-1 text-[11px] font-bold leading-none text-white"
                    >
                      {{ t('dispatch.cellGroupBadge') }}
                    </span>
                    <span class="min-w-0 overflow-hidden whitespace-nowrap text-clip text-[12px] font-bold text-slate-900">
                      {{ col.title }}
                    </span>
                    <span
                      v-if="col.compareMeta && col.abnormalCount > 0"
                      class="shrink-0 rounded-full bg-rose-50 px-0.5 text-[10px] font-bold leading-none text-rose-700"
                    >
                      🔴{{ col.abnormalCount }}
                    </span>
                  </div>

                  <template v-if="col.compareMeta">
                    <span
                      :class="[
                        'truncate text-[11px] font-semibold',
                        col.compareMeta.hasTaughtBefore ? 'text-emerald-700' : 'text-slate-600',
                      ]"
                    >
                      {{ formatCompareTierText(col) }}
                    </span>
                    <div class="flex items-center justify-between gap-1">
                      <span class="truncate text-[11px] font-medium text-slate-600">
                        {{ t('dispatch.compareWeeklyBooked', { n: col.compareMeta.weeklyBookedCount }) }}
                      </span>
                      <button
                        v-if="col.teacherId"
                        type="button"
                        class="shrink-0 rounded bg-indigo-600 px-1 py-0.5 text-[10px] font-bold leading-none text-white hover:bg-indigo-700"
                        @click="emit('comparePickCandidate', col.teacherId)"
                      >
                        {{ t('dispatch.comparePickBtn') }}
                      </button>
                    </div>
                  </template>
                  <div v-else class="flex items-center justify-between gap-0.5">
                    <span class="truncate text-[11px] font-medium text-slate-600">
                      {{ col.subtitle }}
                    </span>
                    <span
                      v-if="col.abnormalCount > 0"
                      class="shrink-0 rounded-full bg-rose-50 px-0.5 text-[10px] font-bold leading-none text-rose-700"
                    >
                      🔴{{ col.abnormalCount }}
                    </span>
                  </div>
                </div>

                <!-- Column Cells -->
                <template v-for="slot in visibleTimeSlots" :key="`${col.key}-${slot}`">
                  <template v-if="col.cells[slot] && !col.cells[slot].coveredByPrevSlot">
                    <!-- 1-Hour Group Class Cell (h-14) -->
                    <div
                      v-if="col.cells[slot].spanRows === 2"
                      :class="[
                        'relative h-14 w-full border-b border-slate-100 p-px',
                        isPastSlot(slot) ? 'opacity-60' : '',
                      ]"
                    >
                      <button
                        type="button"
                        :data-testid="`dispatch-cell-${col.key}-${slot}`"
                        :class="[
                          'relative flex h-full w-full min-w-0 flex-col items-center justify-center overflow-hidden rounded-md border px-0.5 py-0.5 text-center transition active:scale-95',
                          cellButtonClasses(col, col.cells[slot]),
                        ]"
                        :aria-label="buildCellAriaLabel(col, col.cells[slot])"
                        @click="handleCellClick(col, col.cells[slot])"
                      >
                        <span class="max-h-full w-full overflow-hidden break-all text-center text-[9.5px] font-bold leading-[11.5px]">
                          {{ formatGroupGridFullLabel(groupDisplayText(col.cells[slot])) }}
                        </span>

                        <!-- Top-right micro status badges -->
                        <span
                          v-if="col.cells[slot].color === 'RED_LEAVE_PENDING'"
                          class="pointer-events-none absolute right-0 top-0 rounded-bl bg-rose-600 px-0.5 text-[7.5px] font-bold leading-[10px] text-white"
                        >
                          {{ t('dispatch.cellPendingSub') }}
                        </span>
                        <span
                          v-else-if="
                            col.cells[slot].color === 'PURPLE_SUB_COVER' ||
                            col.cells[slot].color === 'BLUE_SUBBED'
                          "
                          class="pointer-events-none absolute right-0 top-0 rounded-bl bg-purple-600 px-0.5 text-[7.5px] font-bold leading-[10px] text-white"
                        >
                          {{ t('calendar.badges.sub') }}
                        </span>
                        <span
                          v-else-if="col.cells[slot].attendanceMark"
                          class="pointer-events-none absolute right-0.5 top-0.5 text-[11px] leading-none"
                          :aria-label="t('dispatch.attendanceAlertAria')"
                        >
                          ⚠️
                        </span>
                        <span
                          v-else-if="col.cells[slot].isNearUnder3h"
                          class="pointer-events-none absolute right-0.5 top-0.5 text-[11px] leading-none"
                        >
                          ⚡
                        </span>

                        <!-- Current-time red line -->
                        <span
                          v-if="isNowInSlot(slot)"
                          class="pointer-events-none absolute inset-x-0 top-[21px] border-t-2 border-rose-500"
                        />
                        <span
                          v-else-if="isNowInSecondHalf(slot)"
                          class="pointer-events-none absolute inset-x-0 top-[49px] border-t-2 border-rose-500"
                        />
                      </button>
                    </div>

                    <!-- 30-Minute 1v1 / Non-Lesson Cell (h-7) -->
                    <div
                      v-else
                      :class="[
                        'relative h-7 w-full border-b border-slate-100 p-px',
                        (isPastSlot(slot) || isExpiredEmptyCell(col.cells[slot])) && effectiveCellColor(col.cells[slot]) !== 'GRAY_EXPIRED' ? 'opacity-60' : '',
                      ]"
                    >
                      <button
                        type="button"
                        :data-testid="`dispatch-cell-${col.key}-${slot}`"
                        :disabled="!isInteractiveCell(col, col.cells[slot])"
                        :class="[
                          'relative flex h-full w-full min-w-0 items-center justify-center overflow-hidden rounded-md border px-0.5 leading-none',
                          effectiveCellColor(col.cells[slot]) === 'GRAY_EXPIRED' || isExpiredEmptyCell(col.cells[slot])
                            ? ''
                            : isInteractiveCell(col, col.cells[slot])
                              ? 'transition active:scale-95'
                              : '',
                          isCompareCandidateSlot(col, slot) ? 'ring-2 ring-indigo-500/70' : '',
                          cellButtonClasses(col, col.cells[slot]),
                        ]"
                        :aria-label="buildCellAriaLabel(col, col.cells[slot])"
                        @click="handleCellClick(col, col.cells[slot])"
                      >
                        <span
                          class="max-w-full font-bold"
                          :class="oneOnOneNameClasses(col, col.cells[slot])"
                        >
                          {{ oneOnOneCellText(col, col.cells[slot]) }}
                        </span>

                        <!-- Top-right corner micro badge (does not consume horizontal space) -->
                        <span
                          v-if="oneOnOneCornerBadge(col.cells[slot])"
                          class="pointer-events-none absolute right-0 top-0 rounded-bl bg-white/85 px-0.5 text-[8px] font-bold leading-none text-slate-800"
                        >
                          {{ oneOnOneCornerBadge(col.cells[slot]) }}
                        </span>

                        <!-- Top-left alert micro badge (avoids overlap with top-right corner badge) -->
                        <span
                          v-if="col.cells[slot].attendanceMark"
                          class="pointer-events-none absolute left-0.5 top-0.5 text-[10px] leading-none"
                          :aria-label="t('dispatch.attendanceAlertAria')"
                        >
                          ⚠️
                        </span>
                        <span
                          v-else-if="col.cells[slot].isNearUnder3h && !oneOnOneCornerBadge(col.cells[slot])"
                          class="pointer-events-none absolute right-0.5 top-0.5 text-[10px] leading-none"
                        >
                          ⚡
                        </span>

                        <!-- Current-time red line -->
                        <span
                          v-if="isNowInSlot(slot)"
                          class="pointer-events-none absolute inset-x-0 top-[21px] border-t-2 border-rose-500"
                        />
                      </button>
                    </div>
                  </template>
                </template>
              </div>
            </div>
          </div>
        </div>
      </section>

      <p
        v-if="compareState && columns.length <= 1"
        data-testid="dispatch-compare-empty"
        class="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[12px] font-semibold text-amber-900"
      >
        {{ t('dispatch.compareEmpty') }}
      </p>

      <p class="text-[12px] font-medium leading-relaxed text-slate-600">
        {{ t('dispatch.gridFootnote') }}
      </p>
    </template>
  </div>
</template>
