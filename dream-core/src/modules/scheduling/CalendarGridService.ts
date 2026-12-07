/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { SlotOverrideMapper, type SlotOverrideRecord } from '../../db/SlotOverrideMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import {
  TeacherSlotOccupancyMapper,
  type TeacherSlotOccupancyRecord,
} from '../../db/TeacherSlotOccupancyMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import { CycleAnchorCalculator } from '../shared/CycleAnchorCalculator.js';
import {
  type CalendarCellColor,
  type CalendarGridCellDto,
  type CalendarWeekGridDto,
  type DispatchAnomalyType,
  type FoldedGapDto,
  type SchedulingActorContext,
  type StudentUnscheduledSummaryItem,
  type TeacherScheduleQueryPort,
  TimeSlotClock,
  type TodayDispatchDto,
  type TodayDispatchItemDto,
} from './scheduling.types.js';

const GRID_MIN_SLOT_INDEX = 12; // 06:00
const GRID_MAX_SLOT_INDEX = 47; // 23:30
const DEFAULT_EMPTY_MIN_INDEX = 20; // 10:00
const DEFAULT_EMPTY_MAX_INDEX = 31; // 15:30 (covers up to 16:00)
const FOLD_MIN_SLOTS = 4; // >= 2h
const THREE_HOURS_MS = 3 * 60 * 60 * 1000;

export interface CalendarGridServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  cycleAnchorDate?: string;
  now?: () => number;
}

function buildAllGridSlotTimes(): string[] {
  const slots: string[] = [];
  for (let i = GRID_MIN_SLOT_INDEX; i <= GRID_MAX_SLOT_INDEX; i += 1) {
    slots.push(TimeSlotClock.slotIndexToHm(i));
  }
  return slots;
}

const ALL_GRID_SLOTS = buildAllGridSlotTimes();

/**
 * Computes 7-color weekly calendar grids (Teacher, Student, Group Class) and Today Dispatch views.
 */
export class CalendarGridService {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  private readonly defaultAnchorDate: string;
  private readonly now: () => number;

  constructor(deps: CalendarGridServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(this.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(this.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(this.db);
    this.teacherScheduleQueryPort = deps.teacherScheduleQueryPort;
    this.defaultAnchorDate = deps.cycleAnchorDate ?? '2026-01-05';
    this.now = deps.now ?? (() => Date.now());
  }

  private resolveWeekWindow(params: {
    anchorDate?: string;
    cycleOffset?: number;
    weekIndex?: number;
  }): {
    weekStartDate: string;
    weekEndDate: string;
    cycleIndex: number;
    weekInCycle: number;
    dates: string[];
  } {
    const anchor = params.anchorDate ?? this.defaultAnchorDate;
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(this.now()));
    const currentCycle = CycleAnchorCalculator.calculateCycle(anchor, todayUtc8);

    const cycleOffset = params.cycleOffset ?? 0;
    const weekInCycle = params.weekIndex ?? currentCycle.weekInCycle;
    if (weekInCycle < 1 || weekInCycle > 4) {
      throw new ApiError('weekIndex must be between 1 and 4', 400, 'INVALID_WEEK_INDEX');
    }

    const cycleIndex = currentCycle.cycleIndex + cycleOffset;
    const cycleStartDate = TimeSlotClock.addDaysIsoDate(anchor, cycleIndex * 28);
    const weekStartDate = TimeSlotClock.addDaysIsoDate(cycleStartDate, (weekInCycle - 1) * 7);
    const weekEndDate = TimeSlotClock.addDaysIsoDate(weekStartDate, 6);

    const dates: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      dates.push(TimeSlotClock.addDaysIsoDate(weekStartDate, i));
    }

    return { weekStartDate, weekEndDate, cycleIndex, weekInCycle, dates };
  }

  private applyBoundingBoxAndFold(
    days: Array<{ lessonDate: string; weekday: number; cells: Record<string, CalendarGridCellDto> }>
  ): {
    minTimeSlot: string;
    maxTimeSlot: string;
    visibleTimeSlots: string[];
    foldedGaps: FoldedGapDto[];
  } {
    let minIdx = Number.POSITIVE_INFINITY;
    let maxIdx = Number.NEGATIVE_INFINITY;

    const nonGrayBySlotIndex = new Map<number, boolean>();

    for (let i = GRID_MIN_SLOT_INDEX; i <= GRID_MAX_SLOT_INDEX; i += 1) {
      const hm = TimeSlotClock.slotIndexToHm(i);
      let anyNonGray = false;
      for (const day of days) {
        const cell = day.cells[hm];
        if (cell && cell.color !== 'GRAY_OFF') {
          anyNonGray = true;
          break;
        }
      }
      nonGrayBySlotIndex.set(i, anyNonGray);
      if (anyNonGray) {
        if (i < minIdx) minIdx = i;
        if (i > maxIdx) maxIdx = i;
      }
    }

    if (!Number.isFinite(minIdx) || !Number.isFinite(maxIdx)) {
      const visibleTimeSlots: string[] = [];
      for (let i = DEFAULT_EMPTY_MIN_INDEX; i <= DEFAULT_EMPTY_MAX_INDEX; i += 1) {
        visibleTimeSlots.push(TimeSlotClock.slotIndexToHm(i));
      }
      return {
        minTimeSlot: TimeSlotClock.slotIndexToHm(DEFAULT_EMPTY_MIN_INDEX),
        maxTimeSlot: TimeSlotClock.slotIndexToHm(DEFAULT_EMPTY_MAX_INDEX + 1),
        visibleTimeSlots,
        foldedGaps: [],
      };
    }

    const visibleTimeSlots: string[] = [];
    const foldedGaps: FoldedGapDto[] = [];

    let cursor = minIdx;
    while (cursor <= maxIdx) {
      if (nonGrayBySlotIndex.get(cursor)) {
        visibleTimeSlots.push(TimeSlotClock.slotIndexToHm(cursor));
        cursor += 1;
        continue;
      }

      let runEnd = cursor;
      while (runEnd + 1 <= maxIdx && !nonGrayBySlotIndex.get(runEnd + 1)) {
        runEnd += 1;
      }
      const runLength = runEnd - cursor + 1;
      if (runLength >= FOLD_MIN_SLOTS) {
        foldedGaps.push({
          startAt: TimeSlotClock.slotIndexToHm(cursor),
          endAt: TimeSlotClock.slotIndexToHm(runEnd + 1),
          slotCount: runLength,
        });
      }
      for (let k = cursor; k <= runEnd; k += 1) {
        visibleTimeSlots.push(TimeSlotClock.slotIndexToHm(k));
      }
      cursor = runEnd + 1;
    }

    return {
      minTimeSlot: TimeSlotClock.slotIndexToHm(minIdx),
      maxTimeSlot: TimeSlotClock.slotIndexToHm(maxIdx + 1),
      visibleTimeSlots,
      foldedGaps,
    };
  }

  async getTeacherWeekGrid(
    params: {
      teacherId: string;
      cycleOffset?: number;
      weekIndex?: number;
      anchorDate?: string;
    },
    actor: SchedulingActorContext
  ): Promise<CalendarWeekGridDto> {
    if (actor.role === 'TEACHER' && actor.teacherProfileId !== params.teacherId) {
      throw new ApiError('Teachers can only view their own calendar', 403, 'FORBIDDEN');
    }

    const isParent = actor.role === 'PARENT';
    const window = this.resolveWeekWindow(params);
    const scheduleCtx = this.teacherScheduleQueryPort
      ? await this.teacherScheduleQueryPort.getScheduleContext(params.teacherId)
      : null;

    const [lessons, occupancies, overrides, parentChildren] = await Promise.all([
      this.timeslotMapper.findTeacherLessonsInRange(
        params.teacherId,
        window.weekStartDate,
        window.weekEndDate
      ),
      this.occupancyMapper.findByTeacherInRange(
        params.teacherId,
        window.weekStartDate,
        window.weekEndDate
      ),
      this.slotOverrideMapper.findByTeacherInRange(
        params.teacherId,
        window.weekStartDate,
        window.weekEndDate
      ),
      isParent
        ? this.studentProfileMapper.listByParentAccount(actor.accountId, false)
        : Promise.resolve([]),
    ]);

    const ownedChildIds = isParent ? new Set(parentChildren.map((s) => s.id)) : null;

    const classIds = isParent
      ? []
      : [
          ...new Set(lessons.map((l) => l.classId).filter((id): id is string => Boolean(id))),
        ];
    const classMap = new Map<string, { shortName: string; monitorProfileId: string }>();
    const monitorNameMap = new Map<string, string>();

    for (const cid of classIds) {
      const cls = await this.classMapper.findById(cid);
      if (cls) {
        classMap.set(cid, { shortName: cls.shortName, monitorProfileId: cls.monitorProfileId });
        if (!monitorNameMap.has(cls.monitorProfileId)) {
          const monitor = await this.monitorProfileMapper.findById(cls.monitorProfileId);
          if (monitor) {
            monitorNameMap.set(cls.monitorProfileId, monitor.displayName);
          }
        }
      }
    }

    const lessonMap = new Map<string, TimeslotRecord>();
    for (const lesson of lessons) {
      if (lesson.lessonDate && lesson.slotStartAt) {
        lessonMap.set(`${lesson.lessonDate}|${lesson.slotStartAt}`, lesson);
      }
    }

    const holdMap = new Map<string, TeacherSlotOccupancyRecord>();
    for (const occ of occupancies) {
      if (occ.occupancyKind === 'RENEWAL_HOLD') {
        holdMap.set(`${occ.lessonDate}|${occ.slotStartAt}`, occ);
      }
    }

    const overrideMap = new Map<string, SlotOverrideRecord>();
    for (const ov of overrides) {
      overrideMap.set(`${ov.lessonDate}|${ov.slotStartAt}`, ov);
    }

    const days = window.dates.map((lessonDate) => {
      const weekday = TimeSlotClock.getWeekdayIso(lessonDate);
      const templateSlots = new Set(
        scheduleCtx?.weeklyTemplate[String(weekday) as keyof typeof scheduleCtx.weeklyTemplate] ?? []
      );
      const isResignedDate = Boolean(
        scheduleCtx?.resignationDate && lessonDate >= scheduleCtx.resignationDate
      );

      const cells: Record<string, CalendarGridCellDto> = {};
      let skipNextSlotAsGroupSecondHalf = false;

      for (const slotStartAt of ALL_GRID_SLOTS) {
        const slotEndAt = TimeSlotClock.slotIndexToHm(
          TimeSlotClock.hmToSlotIndex(slotStartAt) + 1
        );
        const key = `${lessonDate}|${slotStartAt}`;

        if (skipNextSlotAsGroupSecondHalf) {
          skipNextSlotAsGroupSecondHalf = false;
          cells[slotStartAt] = isParent
            ? {
                lessonDate,
                slotStartAt,
                slotEndAt,
                color: 'GRAY_OFF',
                spanRows: 1,
                isReadOnly: true,
              }
            : {
                lessonDate,
                slotStartAt,
                slotEndAt,
                color: 'TEAL_GROUP',
                spanRows: 1,
                coveredByPrevSlot: true,
              };
          continue;
        }

        const lesson = lessonMap.get(key);
        if (lesson) {
          let color: CalendarCellColor;
          let subRole: 'ORIGINAL' | 'COVER' | null = null;

          if (
            lesson.currentTeacherId === params.teacherId &&
            lesson.originalTeacherId !== params.teacherId
          ) {
            color = 'PURPLE_SUB_COVER';
            subRole = 'COVER';
          } else if (
            lesson.originalTeacherId === params.teacherId &&
            lesson.currentTeacherId !== params.teacherId
          ) {
            color = 'BLUE_SUBBED';
            subRole = 'ORIGINAL';
          } else if (lesson.leaveState === 'PENDING_REASSIGN') {
            color = 'RED_LEAVE_PENDING';
          } else if (lesson.slotKind === 'GROUP') {
            color = 'TEAL_GROUP';
          } else if (lesson.scheduleKind === 'FIXED') {
            color = 'ORANGE_FIXED';
          } else {
            color = 'YELLOW_TEMP';
          }

          const isGroup = lesson.slotKind === 'GROUP';
          if (isGroup) {
            skipNextSlotAsGroupSecondHalf = true;
          }

          if (isParent) {
            const targetStudentId = lesson.actualStudentProfileId ?? lesson.studentProfileId ?? '';
            if (isGroup || !ownedChildIds?.has(targetStudentId)) {
              cells[slotStartAt] = {
                lessonDate,
                slotStartAt,
                slotEndAt,
                color: 'GRAY_OFF',
                spanRows: 1,
                isReadOnly: true,
              };
            } else {
              cells[slotStartAt] = {
                lessonDate,
                slotStartAt,
                slotEndAt: lesson.slotEndAt ?? slotEndAt,
                color,
                spanRows: 1,
                timeslotId: lesson.id,
                scheduleKind: lesson.scheduleKind,
                leaveState: lesson.leaveState ?? 'NONE',
                studentProfileId: targetStudentId,
                monitorDisplayName: null,
                isReadOnly: true,
                subRole,
              };
            }
            continue;
          }

          const clsInfo = lesson.classId ? classMap.get(lesson.classId) : undefined;
          let monitorDisplayName: string | null = null;
          if (clsInfo) {
            const isSameMonitor =
              actor.role === 'MONITOR' &&
              actor.monitorProfileId &&
              clsInfo.monitorProfileId === actor.monitorProfileId;
            if (actor.role === 'ADMIN' || isSameMonitor) {
              monitorDisplayName = monitorNameMap.get(clsInfo.monitorProfileId) ?? null;
            }
          }

          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt: lesson.slotEndAt ?? slotEndAt,
            color,
            spanRows: isGroup ? 2 : 1,
            timeslotId: lesson.id,
            orderId: lesson.orderId,
            scheduleKind: lesson.scheduleKind,
            leaveState: lesson.leaveState ?? 'NONE',
            studentProfileId: lesson.actualStudentProfileId ?? lesson.studentProfileId,
            classId: lesson.classId,
            classShortName: clsInfo?.shortName ?? null,
            monitorDisplayName,
            subRole,
          };
          continue;
        }

        const hold = holdMap.get(key);
        if (hold) {
          cells[slotStartAt] = isParent
            ? {
                lessonDate,
                slotStartAt,
                slotEndAt,
                color: 'GRAY_OFF',
                spanRows: 1,
                isReadOnly: true,
              }
            : {
                lessonDate,
                slotStartAt,
                slotEndAt,
                color: 'RENEWAL_HOLD',
                spanRows: 1,
                orderId: hold.renewalOrderId ?? undefined,
                studentProfileId: hold.holdStudentProfileId,
                classId: hold.holdClassId,
                isGroupHold: hold.holdClassId !== null,
              };
          continue;
        }

        const override = overrideMap.get(key);
        if (override) {
          if (isParent && override.overrideType === 'LEAVE_UNAVAILABLE') {
            cells[slotStartAt] = {
              lessonDate,
              slotStartAt,
              slotEndAt,
              color: 'GRAY_OFF',
              spanRows: 1,
              isReadOnly: true,
            };
            continue;
          }
          let color: CalendarCellColor = 'GRAY_OFF';
          if (override.overrideType === 'LEAVE_UNAVAILABLE') {
            color = 'RED_LEAVE';
          } else if (override.overrideType === 'TEMP_OPEN') {
            color = isResignedDate ? 'GRAY_OFF' : 'GREEN_OPEN';
          } else {
            color = 'GRAY_OFF';
          }
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color,
            spanRows: 1,
            ...(isParent ? { isReadOnly: color !== 'GREEN_OPEN' } : {}),
          };
          continue;
        }

        const isOpenInTemplate = !isResignedDate && templateSlots.has(slotStartAt);
        const templateColor: CalendarCellColor = isOpenInTemplate ? 'GREEN_OPEN' : 'GRAY_OFF';
        cells[slotStartAt] = {
          lessonDate,
          slotStartAt,
          slotEndAt,
          color: templateColor,
          spanRows: 1,
          ...(isParent ? { isReadOnly: !isOpenInTemplate } : {}),
        };
      }

      return { lessonDate, weekday, cells };
    });

    const trimmed = this.applyBoundingBoxAndFold(days);

    return {
      weekStartDate: window.weekStartDate,
      weekEndDate: window.weekEndDate,
      cycleIndex: window.cycleIndex,
      weekInCycle: window.weekInCycle,
      minTimeSlot: trimmed.minTimeSlot,
      maxTimeSlot: trimmed.maxTimeSlot,
      visibleTimeSlots: trimmed.visibleTimeSlots,
      foldedGaps: trimmed.foldedGaps,
      days,
      pendingPriceSchedule: isParent ? null : (scheduleCtx?.pendingPriceSchedule ?? null),
      resignationDate: scheduleCtx?.resignationDate ?? null,
      teacherMeta: scheduleCtx
        ? {
            teacherId: scheduleCtx.teacherId,
            displayName: scheduleCtx.displayName ?? '',
            priceTierPoints: scheduleCtx.currentPricePoints,
            monitorProfileId: scheduleCtx.monitorProfileId,
          }
        : null,
    };
  }

  private buildUnscheduledSummary(
    rows: Array<{
      priceTierPoints: number | null;
      extraPrepFeePoints: 0 | 10;
      lessonCount: number;
    }>
  ): StudentUnscheduledSummaryItem[] {
    const grouped = new Map<string, StudentUnscheduledSummaryItem>();
    for (const row of rows) {
      if (
        row.priceTierPoints === null ||
        !Number.isFinite(row.priceTierPoints) ||
        row.lessonCount <= 0
      ) {
        continue;
      }
      const extraPrepFeePoints: 0 | 10 = row.extraPrepFeePoints === 10 ? 10 : 0;
      const key = `${row.priceTierPoints}|${extraPrepFeePoints}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.count += row.lessonCount;
      } else {
        grouped.set(key, {
          priceTierPoints: row.priceTierPoints,
          extraPrepFeePoints,
          count: row.lessonCount,
        });
      }
    }
    return Array.from(grouped.values())
      .filter((item) => item.count > 0)
      .sort((a, b) => {
        if (a.priceTierPoints !== b.priceTierPoints) {
          return a.priceTierPoints - b.priceTierPoints;
        }
        return a.extraPrepFeePoints - b.extraPrepFeePoints;
      });
  }

  async getStudentWeekGrid(
    params: {
      studentProfileId: string;
      cycleOffset?: number;
      weekIndex?: number;
      anchorDate?: string;
    },
    actor: SchedulingActorContext
  ): Promise<CalendarWeekGridDto> {
    if (actor.role === 'TEACHER') {
      throw new ApiError('Teachers cannot access student week grid', 403, 'FORBIDDEN');
    }
    if (actor.role === 'PARENT') {
      const owned = await this.studentProfileMapper.isOwnedByAccount(
        params.studentProfileId,
        actor.accountId
      );
      if (!owned) {
        throw new ApiError('Student profile does not belong to current parent', 403, 'FORBIDDEN');
      }
    }

    const window = this.resolveWeekWindow(params);

    const [oneOnOneLessons, oneOnOneHolds, activeClassIds, rawUnscheduledSummary] =
      await Promise.all([
        this.timeslotMapper.findStudent1v1LessonsInRange(
          params.studentProfileId,
          window.weekStartDate,
          window.weekEndDate
        ),
        this.occupancyMapper.findHoldsByStudentInRange(
          params.studentProfileId,
          window.weekStartDate,
          window.weekEndDate
        ),
        this.classStudentMapper.listActiveClassIdsByStudent(params.studentProfileId),
        typeof this.timeslotMapper.listUnscheduledSummaryByStudent === 'function'
          ? this.timeslotMapper.listUnscheduledSummaryByStudent(params.studentProfileId)
          : Promise.resolve([]),
      ]);

    const groupLessons = await this.timeslotMapper.findGroupLessonsByClassIdsInRange(
      activeClassIds,
      window.weekStartDate,
      window.weekEndDate
    );

    const s1v1Keys = new Set<string>();
    const oneOnOneByKey = new Map<string, TimeslotRecord>();
    for (const l of oneOnOneLessons) {
      if (l.lessonDate && l.slotStartAt) {
        const key = `${l.lessonDate}|${l.slotStartAt}`;
        s1v1Keys.add(key);
        oneOnOneByKey.set(key, l);
      }
    }

    const holdByKey = new Map<string, TeacherSlotOccupancyRecord>();
    for (const h of oneOnOneHolds) {
      const key = `${h.lessonDate}|${h.slotStartAt}`;
      s1v1Keys.add(key);
      holdByKey.set(key, h);
    }

    const groupRenderMap = new Map<string, { lesson: TimeslotRecord; isFirstHalf: boolean }>();
    const groupOccupiedHalfSet = new Set<string>();

    for (const g of groupLessons) {
      if (!g.lessonDate || !g.slotStartAt) {
        continue;
      }
      const firstHm = g.slotStartAt;
      const secondHm = TimeSlotClock.slotIndexToHm(TimeSlotClock.hmToSlotIndex(firstHm) + 1);
      const firstKey = `${g.lessonDate}|${firstHm}`;
      const secondKey = `${g.lessonDate}|${secondHm}`;

      const overlaps1v1 = s1v1Keys.has(firstKey) || s1v1Keys.has(secondKey);
      if (overlaps1v1) {
        if (!s1v1Keys.has(firstKey)) {
          groupOccupiedHalfSet.add(firstKey);
        }
        if (!s1v1Keys.has(secondKey)) {
          groupOccupiedHalfSet.add(secondKey);
        }
      } else {
        groupRenderMap.set(firstKey, { lesson: g, isFirstHalf: true });
        groupRenderMap.set(secondKey, { lesson: g, isFirstHalf: false });
      }
    }

    const days = window.dates.map((lessonDate) => {
      const weekday = TimeSlotClock.getWeekdayIso(lessonDate);
      const cells: Record<string, CalendarGridCellDto> = {};

      for (const slotStartAt of ALL_GRID_SLOTS) {
        const slotEndAt = TimeSlotClock.slotIndexToHm(
          TimeSlotClock.hmToSlotIndex(slotStartAt) + 1
        );
        const key = `${lessonDate}|${slotStartAt}`;

        const lesson1v1 = oneOnOneByKey.get(key);
        if (lesson1v1) {
          let color: CalendarCellColor =
            lesson1v1.scheduleKind === 'FIXED' ? 'ORANGE_FIXED' : 'YELLOW_TEMP';
          if (lesson1v1.leaveState === 'PENDING_REASSIGN') {
            color = 'RED_LEAVE_PENDING';
          } else if (
            lesson1v1.currentTeacherId &&
            lesson1v1.originalTeacherId &&
            lesson1v1.currentTeacherId !== lesson1v1.originalTeacherId
          ) {
            color = 'BLUE_SUBBED';
          }
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color,
            spanRows: 1,
            timeslotId: lesson1v1.id,
            orderId: lesson1v1.orderId,
            scheduleKind: lesson1v1.scheduleKind,
            leaveState: lesson1v1.leaveState ?? 'NONE',
          };
          continue;
        }

        const hold = holdByKey.get(key);
        if (hold) {
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color: 'RENEWAL_HOLD',
            spanRows: 1,
            orderId: hold.renewalOrderId ?? undefined,
            isGroupHold: false,
          };
          continue;
        }

        if (groupOccupiedHalfSet.has(key)) {
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color: 'GRAY_GROUP_OCCUPIED',
            spanRows: 1,
            isReadOnly: true,
          };
          continue;
        }

        const grp = groupRenderMap.get(key);
        if (grp) {
          if (!grp.isFirstHalf) {
            cells[slotStartAt] = {
              lessonDate,
              slotStartAt,
              slotEndAt,
              color: 'TEAL_GROUP',
              spanRows: 1,
              coveredByPrevSlot: true,
            };
          } else {
            const isSubbed =
              grp.lesson.currentTeacherId &&
              grp.lesson.originalTeacherId &&
              grp.lesson.currentTeacherId !== grp.lesson.originalTeacherId;
            cells[slotStartAt] = {
              lessonDate,
              slotStartAt,
              slotEndAt: grp.lesson.slotEndAt ?? slotEndAt,
              color: isSubbed ? 'BLUE_SUBBED' : 'TEAL_GROUP',
              spanRows: 2,
              timeslotId: grp.lesson.id,
              classId: grp.lesson.classId,
            };
          }
          continue;
        }

        cells[slotStartAt] = {
          lessonDate,
          slotStartAt,
          slotEndAt,
          color: 'GRAY_OFF',
          spanRows: 1,
        };
      }

      return { lessonDate, weekday, cells };
    });

    const trimmed = this.applyBoundingBoxAndFold(days);
    const unscheduledSummary = this.buildUnscheduledSummary(rawUnscheduledSummary);

    return {
      weekStartDate: window.weekStartDate,
      weekEndDate: window.weekEndDate,
      cycleIndex: window.cycleIndex,
      weekInCycle: window.weekInCycle,
      minTimeSlot: trimmed.minTimeSlot,
      maxTimeSlot: trimmed.maxTimeSlot,
      visibleTimeSlots: trimmed.visibleTimeSlots,
      foldedGaps: trimmed.foldedGaps,
      days,
      unscheduledSummary,
    };
  }

  async getGroupClassWeekGrid(
    params: {
      classId: string;
      cycleOffset?: number;
      weekIndex?: number;
      anchorDate?: string;
    },
    actor: SchedulingActorContext
  ): Promise<CalendarWeekGridDto> {
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR') {
      throw new ApiError('Only monitors or administrators can view group class grid', 403, 'FORBIDDEN');
    }

    const cls = await this.classMapper.findById(params.classId);
    if (!cls) {
      throw new ApiError('Group class not found', 404, 'CLASS_NOT_FOUND');
    }
    if (
      actor.role === 'MONITOR' &&
      !actor.isPermanentMasterAdmin &&
      cls.monitorProfileId !== actor.monitorProfileId
    ) {
      throw new ApiError(
        'Only the owning monitor or administrator can view this group class grid',
        403,
        'FORBIDDEN'
      );
    }

    const window = this.resolveWeekWindow(params);
    const [lessons, holds] = await Promise.all([
      this.timeslotMapper.findGroupLessonsByClassIdsInRange(
        [params.classId],
        window.weekStartDate,
        window.weekEndDate
      ),
      this.occupancyMapper.findHoldsByClassIdsInRange(
        [params.classId],
        window.weekStartDate,
        window.weekEndDate
      ),
    ]);

    const lessonByKey = new Map<string, TimeslotRecord>();
    for (const l of lessons) {
      if (l.lessonDate && l.slotStartAt) {
        lessonByKey.set(`${l.lessonDate}|${l.slotStartAt}`, l);
      }
    }

    const holdByKey = new Map<string, TeacherSlotOccupancyRecord>();
    for (const h of holds) {
      holdByKey.set(`${h.lessonDate}|${h.slotStartAt}`, h);
    }

    const days = window.dates.map((lessonDate) => {
      const weekday = TimeSlotClock.getWeekdayIso(lessonDate);
      const cells: Record<string, CalendarGridCellDto> = {};
      let skipNext = false;

      for (const slotStartAt of ALL_GRID_SLOTS) {
        const slotEndAt = TimeSlotClock.slotIndexToHm(
          TimeSlotClock.hmToSlotIndex(slotStartAt) + 1
        );
        const key = `${lessonDate}|${slotStartAt}`;

        if (skipNext) {
          skipNext = false;
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color: 'TEAL_GROUP',
            spanRows: 1,
            coveredByPrevSlot: true,
          };
          continue;
        }

        const lesson = lessonByKey.get(key);
        if (lesson) {
          skipNext = true;
          let color: CalendarCellColor = 'TEAL_GROUP';
          if (lesson.leaveState === 'PENDING_REASSIGN') {
            color = 'RED_LEAVE_PENDING';
          } else if (
            lesson.currentTeacherId &&
            lesson.originalTeacherId &&
            lesson.currentTeacherId !== lesson.originalTeacherId
          ) {
            color = 'BLUE_SUBBED';
          }
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt: lesson.slotEndAt ?? slotEndAt,
            color,
            spanRows: 2,
            timeslotId: lesson.id,
            classId: cls.id,
            classShortName: cls.shortName,
            leaveState: lesson.leaveState ?? 'NONE',
          };
          continue;
        }

        const hold = holdByKey.get(key);
        if (hold) {
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color: 'RENEWAL_HOLD',
            spanRows: 1,
            orderId: hold.renewalOrderId ?? undefined,
            classId: cls.id,
            classShortName: cls.shortName,
            isGroupHold: true,
          };
          continue;
        }

        cells[slotStartAt] = {
          lessonDate,
          slotStartAt,
          slotEndAt,
          color: 'GRAY_OFF',
          spanRows: 1,
        };
      }

      return { lessonDate, weekday, cells };
    });

    const trimmed = this.applyBoundingBoxAndFold(days);

    return {
      weekStartDate: window.weekStartDate,
      weekEndDate: window.weekEndDate,
      cycleIndex: window.cycleIndex,
      weekInCycle: window.weekInCycle,
      minTimeSlot: trimmed.minTimeSlot,
      maxTimeSlot: trimmed.maxTimeSlot,
      visibleTimeSlots: trimmed.visibleTimeSlots,
      foldedGaps: trimmed.foldedGaps,
      days,
    };
  }

  async getTodayDispatch(
    params: {
      dayOffset: number;
      viewMode: 'TEACHER' | 'STUDENT_CLASS';
      onlyAnomaly?: boolean;
    },
    actor: SchedulingActorContext
  ): Promise<TodayDispatchDto> {
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR') {
      throw new ApiError('Only monitors or administrators can access today dispatch', 403, 'FORBIDDEN');
    }
    if (!Number.isInteger(params.dayOffset) || params.dayOffset < -1 || params.dayOffset > 3) {
      throw new ApiError('dayOffset must be between -1 and 3', 400, 'OUTSIDE_BOOKING_WINDOW');
    }

    const nowMs = this.now();
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(nowMs));
    const targetDate = TimeSlotClock.addDaysIsoDate(todayUtc8, params.dayOffset);
    const lessons = await this.timeslotMapper.findLessonsByDateForDispatch(targetDate);

    const classIds = [
      ...new Set(lessons.map((l) => l.classId).filter((id): id is string => Boolean(id))),
    ];
    const classMonitorMap = new Map<string, string>();
    const monitorNameMap = new Map<string, string>();

    for (const cid of classIds) {
      const cls = await this.classMapper.findById(cid);
      if (cls) {
        classMonitorMap.set(cid, cls.monitorProfileId);
        if (!monitorNameMap.has(cls.monitorProfileId)) {
          const monitor = await this.monitorProfileMapper.findById(cls.monitorProfileId);
          if (monitor) {
            monitorNameMap.set(cls.monitorProfileId, monitor.displayName);
          }
        }
      }
    }

    const items: TodayDispatchItemDto[] = [];
    const anomalies: TodayDispatchItemDto[] = [];

    for (const l of lessons) {
      const startMs = l.lessonStartAt ? l.lessonStartAt.getTime() : null;
      const endMs = l.lessonEndAt ? l.lessonEndAt.getTime() : null;

      let anomalyType: DispatchAnomalyType | null = null;
      if (l.leaveState === 'PENDING_REASSIGN') {
        if (startMs !== null && startMs - nowMs <= THREE_HOURS_MS) {
          anomalyType = 'EMERGENCY_RESCUE';
        } else {
          anomalyType = 'PENDING_REASSIGN';
        }
      } else if (l.status === 'SCHEDULED' && endMs !== null && endMs < nowMs) {
        anomalyType = 'ATTENDANCE_ANOMALY';
      }

      const ownerMonitorId = l.classId ? (classMonitorMap.get(l.classId) ?? null) : null;
      let monitorDisplayName: string | null = null;
      if (ownerMonitorId) {
        const isSameMonitor =
          actor.role === 'MONITOR' && actor.monitorProfileId === ownerMonitorId;
        if (actor.role === 'ADMIN' || isSameMonitor) {
          monitorDisplayName = monitorNameMap.get(ownerMonitorId) ?? null;
        }
      }

      const item: TodayDispatchItemDto = {
        timeslotId: l.id,
        lessonDate: l.lessonDate ?? targetDate,
        slotStartAt: l.slotStartAt ?? '00:00',
        slotEndAt: l.slotEndAt ?? '00:30',
        lessonStartAt: l.lessonStartAt ?? null,
        lessonEndAt: l.lessonEndAt ?? null,
        slotKind: l.slotKind,
        status: l.status,
        leaveState: l.leaveState ?? 'NONE',
        originalTeacherId: l.originalTeacherId ?? null,
        currentTeacherId: l.currentTeacherId ?? null,
        studentProfileId: l.actualStudentProfileId ?? l.studentProfileId,
        classId: l.classId,
        monitorProfileId: ownerMonitorId,
        monitorDisplayName,
        anomalyType,
      };

      if (anomalyType) {
        anomalies.push(item);
      }
      if (!params.onlyAnomaly || anomalyType !== null) {
        items.push(item);
      }
    }

    return {
      lessonDate: targetDate,
      dayOffset: params.dayOffset,
      isReadOnlyHistory: params.dayOffset === -1,
      viewMode: params.viewMode,
      anomalies,
      items,
    };
  }
}
