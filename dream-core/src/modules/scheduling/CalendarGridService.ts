/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, DatabaseService } from '@topeetop/shared-core';
import {
  AttendanceAnomalyMapper,
  type AttendanceAnomalyRecord,
} from '../../db/AttendanceAnomalyMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import {
  ClassStudentMapper,
  type StudentGroupMembershipSummary,
} from '../../db/ClassStudentMapper.js';
import { CoursewareLevelMapper } from '../../db/CoursewareLevelMapper.js';
import { CoursewareMapper } from '../../db/CoursewareMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { LearningProgressMapper } from '../../db/LearningProgressMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import {
  ScheduleBatchTaskMapper,
  type ScheduleBatchTaskRecord,
} from '../../db/ScheduleBatchTaskMapper.js';
import { SlotOverrideMapper, type SlotOverrideRecord } from '../../db/SlotOverrideMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import {
  SubstitutionTicketMapper,
  type SubstitutionTicketRecord,
} from '../../db/SubstitutionTicketMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import {
  TeacherSlotOccupancyMapper,
  type TeacherSlotOccupancyRecord,
} from '../../db/TeacherSlotOccupancyMapper.js';
import {
  type SlotsByDayMap,
  TeacherWeeklyTemplateMapper,
} from '../../db/TeacherWeeklyTemplateMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  GroupClassRecord,
  LearningProgressRecord,
} from '../../types/classCourseware.types.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import { CycleAnchorCalculator } from '../shared/CycleAnchorCalculator.js';
import type { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import {
  type CalendarCellColor,
  type CalendarCellCoursewareDto,
  type CalendarGridCellDto,
  type CalendarWeekGridDto,
  type DispatchAnomalyType,
  type DispatchAttendanceMark,
  type DispatchScope,
  type FoldedGapDto,
  type LatestUndoableFixedBatchDto,
  type MonitorTeacherWeeklyLoadItem,
  type SchedulingActorContext,
  type StudentUnscheduledSummaryItem,
  type TeacherScheduleContext,
  type TeacherScheduleQueryPort,
  TimeSlotClock,
  type TodayDispatchCellColor,
  type TodayDispatchCellDto,
  type TodayDispatchClassColumnDto,
  type TodayDispatchDto,
  type TodayDispatchItemDto,
  type TodayDispatchStudentColumnDto,
  type TodayDispatchTeacherColumnDto,
} from './scheduling.types.js';
import {
  BATCH_UNDO_OWNER_WINDOW_MS,
  canInstantUndoBatch,
  evaluateBatchUndoSlots,
} from './batchUndoHelper.js';

const GRID_MIN_SLOT_INDEX = 12; // 06:00
const GRID_MAX_SLOT_INDEX = 47; // 23:30
const DEFAULT_EMPTY_MIN_INDEX = 20; // 10:00
const DEFAULT_EMPTY_MAX_INDEX = 31; // 15:30 (covers up to 16:00)
const STUDENT_EMPTY_MIN_INDEX = 32; // 16:00
const STUDENT_EMPTY_MAX_INDEX = 43; // 21:30 (covers up to 22:00)
const STUDENT_MIN_WINDOW_SLOTS = 12; // 6 hours
const DISPATCH_DEFAULT_MIN_INDEX = 18; // 09:00
const DISPATCH_DEFAULT_MAX_INDEX = 33; // 16:30 (covers up to 17:00)
const FOLD_MIN_SLOTS = 4; // >= 2h
const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
const ATTENDANCE_MARK_ANOMALIES = new Set<string>([
  'STUDENT_ABSENT',
  'TEACHER_ABSENT',
  'TEACHER_LATE',
  'TEACHER_EARLY_LEAVE',
]);

export interface CalendarGridServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  learningProgressMapper?: LearningProgressMapper;
  coursewareMapper?: CoursewareMapper;
  coursewareLevelMapper?: CoursewareLevelMapper;
  courseOrderMapper?: CourseOrderMapper;
  scheduleBatchTaskMapper?: ScheduleBatchTaskMapper;
  teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  cycleAnchorDate?: string;
  now?: () => number;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

function buildAllGridSlotTimes(): string[] {
  const slots: string[] = [];
  for (let i = GRID_MIN_SLOT_INDEX; i <= GRID_MAX_SLOT_INDEX; i += 1) {
    slots.push(TimeSlotClock.slotIndexToHm(i));
  }
  return slots;
}

const ALL_GRID_SLOTS = buildAllGridSlotTimes();

interface DispatchTeacherMeta {
  id: string;
  displayName: string;
  monitorProfileId: string | null;
  monitorDisplayName: string | null;
  priceTierPoints: number | null;
  resignationDate: string | null;
}

interface EnrichedDispatchLesson {
  lesson: TimeslotRecord;
  item: TodayDispatchItemDto;
  studentId: string | null;
  cls: GroupClassRecord | null;
  isOwn: boolean;
}

interface CellMaterial {
  processNote: string | null;
  coursewareTitle: string | null;
  coursewareUrl: string | null;
  coursewares: CalendarCellCoursewareDto[];
}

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
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly teacherWeeklyTemplateMapper: TeacherWeeklyTemplateMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly coursewareMapper: CoursewareMapper;
  private readonly coursewareLevelMapper: CoursewareLevelMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly scheduleBatchTaskMapper: ScheduleBatchTaskMapper;
  private readonly teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  private readonly defaultAnchorDate: string;
  private readonly now: () => number;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;

  constructor(deps: CalendarGridServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(this.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(this.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(this.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(this.db);
    this.teacherWeeklyTemplateMapper =
      deps.teacherWeeklyTemplateMapper ?? new TeacherWeeklyTemplateMapper(this.db);
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper(this.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(this.db);
    this.learningProgressMapper =
      deps.learningProgressMapper ?? new LearningProgressMapper(this.db);
    this.coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper(this.db);
    this.coursewareLevelMapper =
      deps.coursewareLevelMapper ?? new CoursewareLevelMapper(this.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(this.db);
    this.scheduleBatchTaskMapper =
      deps.scheduleBatchTaskMapper ?? new ScheduleBatchTaskMapper(this.db);
    this.teacherScheduleQueryPort = deps.teacherScheduleQueryPort;
    this.defaultAnchorDate = deps.cycleAnchorDate ?? '2026-12-28';
    this.now = deps.now ?? (() => Date.now());
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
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
    days: Array<{ lessonDate: string; weekday: number; cells: Record<string, CalendarGridCellDto> }>,
    options?: {
      fullDayFold?: boolean;
      emptyMinIndex?: number;
      emptyMaxIndex?: number;
      minVisibleSlots?: number;
      foldPaddingSlots?: boolean;
    }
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
        if (cell && cell.color !== 'GRAY_OFF' && cell.color !== 'GRAY_EXPIRED') {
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

    if (options?.fullDayFold) {
      return this.applyFullDayFold(nonGrayBySlotIndex, minIdx, maxIdx, {
        emptyMinIndex: options.emptyMinIndex ?? STUDENT_EMPTY_MIN_INDEX,
        emptyMaxIndex: options.emptyMaxIndex ?? STUDENT_EMPTY_MAX_INDEX,
        minVisibleSlots: options.minVisibleSlots ?? STUDENT_MIN_WINDOW_SLOTS,
        foldPaddingSlots: options.foldPaddingSlots ?? true,
      });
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

  private applyFullDayFold(
    nonGrayBySlotIndex: Map<number, boolean>,
    minIdx: number,
    maxIdx: number,
    config: {
      emptyMinIndex: number;
      emptyMaxIndex: number;
      minVisibleSlots: number;
      foldPaddingSlots: boolean;
    }
  ): {
    minTimeSlot: string;
    maxTimeSlot: string;
    visibleTimeSlots: string[];
    foldedGaps: FoldedGapDto[];
  } {
    const visibleTimeSlots = buildAllGridSlotTimes();
    const minTimeSlot = TimeSlotClock.slotIndexToHm(GRID_MIN_SLOT_INDEX);
    const maxTimeSlot = TimeSlotClock.slotIndexToHm(GRID_MAX_SLOT_INDEX + 1);
    const foldedGaps: FoldedGapDto[] = [];

    if (!Number.isFinite(minIdx) || !Number.isFinite(maxIdx)) {
      if (config.emptyMinIndex > GRID_MIN_SLOT_INDEX) {
        foldedGaps.push({
          startAt: minTimeSlot,
          endAt: TimeSlotClock.slotIndexToHm(config.emptyMinIndex),
          slotCount: config.emptyMinIndex - GRID_MIN_SLOT_INDEX,
        });
      }
      if (config.emptyMaxIndex < GRID_MAX_SLOT_INDEX) {
        foldedGaps.push({
          startAt: TimeSlotClock.slotIndexToHm(config.emptyMaxIndex + 1),
          endAt: maxTimeSlot,
          slotCount: GRID_MAX_SLOT_INDEX - config.emptyMaxIndex,
        });
      }
      return {
        minTimeSlot,
        maxTimeSlot,
        visibleTimeSlots,
        foldedGaps,
      };
    }

    let windowStart = minIdx;
    let windowEnd = maxIdx;
    const span = windowEnd - windowStart + 1;
    if (span < config.minVisibleSlots) {
      let needed = config.minVisibleSlots - span;
      const expandAfter = Math.min(needed, GRID_MAX_SLOT_INDEX - windowEnd);
      windowEnd += expandAfter;
      needed -= expandAfter;
      if (needed > 0) {
        windowStart = Math.max(GRID_MIN_SLOT_INDEX, windowStart - needed);
      }
    }

    if (windowStart > GRID_MIN_SLOT_INDEX) {
      foldedGaps.push({
        startAt: minTimeSlot,
        endAt: TimeSlotClock.slotIndexToHm(windowStart),
        slotCount: windowStart - GRID_MIN_SLOT_INDEX,
      });
    }

    const scanStart = config.foldPaddingSlots ? windowStart : minIdx;
    const scanEnd = config.foldPaddingSlots ? windowEnd : maxIdx;
    let cursor = scanStart;
    while (cursor <= scanEnd) {
      if (nonGrayBySlotIndex.get(cursor)) {
        cursor += 1;
        continue;
      }
      let runEnd = cursor;
      while (runEnd + 1 <= scanEnd && !nonGrayBySlotIndex.get(runEnd + 1)) {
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
      cursor = runEnd + 1;
    }

    if (windowEnd < GRID_MAX_SLOT_INDEX) {
      foldedGaps.push({
        startAt: TimeSlotClock.slotIndexToHm(windowEnd + 1),
        endAt: maxTimeSlot,
        slotCount: GRID_MAX_SLOT_INDEX - windowEnd,
      });
    }

    const mergedGaps: FoldedGapDto[] = [];
    for (const gap of foldedGaps) {
      const prev = mergedGaps[mergedGaps.length - 1];
      if (prev && prev.endAt === gap.startAt) {
        prev.endAt = gap.endAt;
        prev.slotCount += gap.slotCount;
      } else {
        mergedGaps.push({ ...gap });
      }
    }

    return {
      minTimeSlot,
      maxTimeSlot,
      visibleTimeSlots,
      foldedGaps: mergedGaps,
    };
  }

  private async resolveCanViewParentTeacherQr(
    actor: SchedulingActorContext
  ): Promise<boolean> {
    if (actor.role !== 'PARENT') {
      return true;
    }
    return this.safeOptionalLoad(
      () => this.courseOrderMapper.hasPaidOneOnOneOrderByParentAccount(actor.accountId),
      false
    );
  }

  private async safeOptionalLoad<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Error && err.message.includes('DatabaseService not initialized')) {
        return fallback;
      }
      throw err;
    }
  }

  private async loadTeachersMetaMap(
    teacherIds: string[]
  ): Promise<
    Map<
      string,
      { displayName: string; monitorProfileId: string | null; classinQrKey: string | null }
    >
  > {
    const result = new Map<
      string,
      { displayName: string; monitorProfileId: string | null; classinQrKey: string | null }
    >();
    const uniqueIds = [...new Set(teacherIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return result;
    }

    if (typeof this.teacherProfileMapper.findAllWithDetails === 'function') {
      const all = await this.safeOptionalLoad(
        () => this.teacherProfileMapper.findAllWithDetails(),
        []
      );
      for (const t of all) {
        result.set(t.id, {
          displayName: t.displayName,
          monitorProfileId: t.monitorProfileId ?? null,
          classinQrKey: t.classinQrKey ?? null,
        });
      }
    }

    if (typeof this.teacherProfileMapper.findById === 'function') {
      for (const tid of uniqueIds) {
        if (result.has(tid)) continue;
        const rec = await this.safeOptionalLoad(() => this.teacherProfileMapper.findById(tid), null);
        if (rec) {
          result.set(rec.id, {
            displayName: rec.displayName,
            monitorProfileId: rec.monitorProfileId ?? null,
            classinQrKey: rec.classinQrKey ?? null,
          });
        }
      }
    }

    return result;
  }

  private async loadStudentsMetaMap(
    studentIds: string[]
  ): Promise<
    Map<
      string,
      {
        englishName: string | null;
        nickname: string | null;
        studentNote: string | null;
        status?: string | null;
      }
    >
  > {
    const result = new Map<
      string,
      {
        englishName: string | null;
        nickname: string | null;
        studentNote: string | null;
        status?: string | null;
      }
    >();
    const uniqueIds = [...new Set(studentIds.filter(Boolean))];
    if (uniqueIds.length === 0) {
      return result;
    }

    if (typeof this.studentProfileMapper.findByIds === 'function') {
      const records = await this.safeOptionalLoad(
        () => this.studentProfileMapper.findByIds(uniqueIds),
        new Map()
      );
      for (const [id, rec] of records.entries()) {
        result.set(id, {
          englishName: rec.englishName ?? null,
          nickname: rec.nickname ?? null,
          studentNote: rec.studentNote ?? null,
          status: rec.status ?? null,
        });
      }
    }

    const missingIds = uniqueIds.filter((id) => !result.has(id));
    if (missingIds.length > 0 && typeof this.studentProfileMapper.findNamesByIds === 'function') {
      const names = await this.safeOptionalLoad(
        () => this.studentProfileMapper.findNamesByIds(missingIds),
        new Map()
      );
      for (const [id, rec] of names.entries()) {
        result.set(id, {
          englishName: rec.englishName ?? null,
          nickname: rec.nickname ?? null,
          studentNote: null,
        });
      }
    }

    return result;
  }

  private async loadPreScheduleOrdersByIds(
    occupancies: TeacherSlotOccupancyRecord[]
  ): Promise<
    Map<
      string,
      {
        id: string;
        preScheduleKind: 'FIXED' | 'TEMP' | null;
        overdueCancelAt: Date | null;
        hasProof: boolean;
        holderAccountId: string | null;
      }
    >
  > {
    const map = new Map<
      string,
      {
        id: string;
        preScheduleKind: 'FIXED' | 'TEMP' | null;
        overdueCancelAt: Date | null;
        hasProof: boolean;
        holderAccountId: string | null;
      }
    >();
    const orderIds = [
      ...new Set(
        occupancies
          .filter((o) => o.occupancyKind === 'PRE_SCHEDULE_HOLD' && o.renewalOrderId)
          .map((o) => o.renewalOrderId as string)
      ),
    ];
    if (orderIds.length === 0 || typeof this.courseOrderMapper.findById !== 'function') {
      return map;
    }
    await Promise.all(
      orderIds.map(async (orderId) => {
        const order = await this.safeOptionalLoad(
          () => this.courseOrderMapper.findById(orderId),
          null
        );
        if (order) {
          map.set(order.id, {
            id: order.id,
            preScheduleKind: order.preScheduleKind ?? null,
            overdueCancelAt: order.overdueCancelAt ?? null,
            hasProof: order.hasProof === true,
            holderAccountId: order.holderAccountId ?? null,
          });
        }
      })
    );
    return map;
  }

  private buildPreScheduleHoldCell(params: {
    lessonDate: string;
    slotStartAt: string;
    slotEndAt: string;
    hold: TeacherSlotOccupancyRecord;
    order?: {
      id: string;
      preScheduleKind: 'FIXED' | 'TEMP' | null;
      overdueCancelAt: Date | null;
      hasProof: boolean;
      holderAccountId: string | null;
    };
    actor: SchedulingActorContext;
    studentEnglishName: string | null;
    studentNickname?: string | null;
    isResponsibleTeacherMonitor: boolean;
  }): CalendarGridCellDto {
    const {
      lessonDate,
      slotStartAt,
      slotEndAt,
      hold,
      order,
      actor,
      studentEnglishName,
      studentNickname,
      isResponsibleTeacherMonitor,
    } = params;
    const kind: 'FIXED' | 'TEMP' = order?.preScheduleKind === 'TEMP' ? 'TEMP' : 'FIXED';
    const color: CalendarCellColor =
      kind === 'TEMP' ? 'PRE_SCHEDULE_TEMP_HOLD' : 'PRE_SCHEDULE_FIXED_HOLD';

    // Teacher view: strictly canonical English nickname + readOnly: true; zero financial/order fields.
    if (actor.role === 'TEACHER') {
      return {
        lessonDate,
        slotStartAt,
        slotEndAt,
        color,
        spanRows: 1,
        studentEnglishName,
        studentNickname: studentNickname ?? null,
        isReadOnly: true,
        isGroupHold: false,
      };
    }

    // Cross-monitor (not responsible for teacher and not funds holder): read-only masked placeholder.
    const isCrossMonitor =
      actor.role === 'MONITOR' &&
      !isResponsibleTeacherMonitor &&
      (!order?.holderAccountId || order.holderAccountId !== actor.accountId);
    if (isCrossMonitor) {
      return {
        lessonDate,
        slotStartAt,
        slotEndAt,
        color,
        spanRows: 1,
        isReadOnly: true,
        isGroupHold: false,
      };
    }

    // Responsible monitor, admin, or owning parent: include drawer navigation fields.
    return {
      lessonDate,
      slotStartAt,
      slotEndAt,
      color,
      spanRows: 1,
      orderId: hold.renewalOrderId ?? undefined,
      studentProfileId: hold.holdStudentProfileId,
      studentEnglishName,
      studentNickname: studentNickname ?? null,
      preScheduleKind: kind,
      overdueCancelAt: order?.overdueCancelAt ? order.overdueCancelAt.toISOString() : null,
      hasProof: order?.hasProof === true,
      isGroupHold: false,
    };
  }

  private async loadNotesAndCourseware(params: {
    studentIds: string[];
    classIds: string[];
  }): Promise<{
    studentMaterials: Map<string, CellMaterial>;
    classMaterials: Map<string, CellMaterial>;
  }> {
    const studentMaterials = new Map<string, CellMaterial>();
    const classMaterials = new Map<string, CellMaterial>();

    if (typeof this.learningProgressMapper.listActiveByTarget !== 'function') {
      return { studentMaterials, classMaterials };
    }

    const uniqueStudents = [...new Set(params.studentIds.filter(Boolean))];
    const uniqueClasses = [...new Set(params.classIds.filter(Boolean))];
    const bindingsByKey = new Map<string, LearningProgressRecord[]>();
    const coursewareIds = new Set<string>();
    const levelIds = new Set<string>();

    const recordBindings = (key: string, list: LearningProgressRecord[]): void => {
      if (list.length === 0) {
        return;
      }
      bindingsByKey.set(key, list);
      for (const binding of list) {
        if (binding.coursewareId) {
          coursewareIds.add(binding.coursewareId);
        }
        if (binding.currentLevelId) {
          levelIds.add(binding.currentLevelId);
        }
      }
    };

    await Promise.all([
      ...uniqueStudents.map(async (sid) => {
        const list = await this.safeOptionalLoad(
          () => this.learningProgressMapper.listActiveByTarget('STUDENT', sid),
          []
        );
        recordBindings(`STUDENT:${sid}`, list);
      }),
      ...uniqueClasses.map(async (cid) => {
        const list = await this.safeOptionalLoad(
          () => this.learningProgressMapper.listActiveByTarget('CLASS', cid),
          []
        );
        recordBindings(`CLASS:${cid}`, list);
      }),
    ]);

    const coursewareMap = new Map<string, { title: string | null; coverKey: string | null }>();
    if (coursewareIds.size > 0) {
      const coursewareIdList = [...coursewareIds];
      if (this.entityDisplayCacheService) {
        const cachedCoursewares = await this.safeOptionalLoad(
          () => this.entityDisplayCacheService!.getCoursewareDisplayByIds(coursewareIdList),
          new Map()
        );
        for (const [cwId, cw] of cachedCoursewares.entries()) {
          coursewareMap.set(cwId, {
            title: cw.nameEn || cw.nameZh || null,
            coverKey: cw.coverKey ?? null,
          });
        }
      } else if (typeof this.coursewareMapper.findByIds === 'function') {
        const batchCoursewares = await this.safeOptionalLoad(
          () => this.coursewareMapper.findByIds(coursewareIdList),
          new Map()
        );
        for (const [cwId, cw] of batchCoursewares.entries()) {
          coursewareMap.set(cwId, {
            title: cw.nameEn || cw.nameZh || null,
            coverKey: cw.coverKey ?? null,
          });
        }
      } else if (typeof this.coursewareMapper.findById === 'function') {
        await Promise.all(
          coursewareIdList.map(async (cwId) => {
            const cw = await this.safeOptionalLoad(
              () => this.coursewareMapper.findById(cwId),
              null
            );
            if (cw) {
              coursewareMap.set(cwId, {
                title: cw.nameEn || cw.nameZh || null,
                coverKey: cw.coverKey ?? null,
              });
            }
          })
        );
      }
    }

    const levelMap = new Map<string, { nameEn: string | null; sampleImageKeys: string[] }>();
    if (levelIds.size > 0) {
      const levelIdList = [...levelIds];
      if (this.entityDisplayCacheService) {
        const cachedLevels = await this.safeOptionalLoad(
          () => this.entityDisplayCacheService!.getCoursewareLevelDisplayByIds(levelIdList),
          new Map()
        );
        for (const [levelId, level] of cachedLevels.entries()) {
          levelMap.set(levelId, {
            nameEn: level.nameEn ?? null,
            sampleImageKeys: Array.isArray(level.sampleImageKeys) ? level.sampleImageKeys : [],
          });
        }
      } else if (
        this.coursewareLevelMapper &&
        typeof this.coursewareLevelMapper.findByIds === 'function'
      ) {
        const batchLevels = await this.safeOptionalLoad(
          () => this.coursewareLevelMapper.findByIds(levelIdList),
          new Map()
        );
        for (const [levelId, level] of batchLevels.entries()) {
          levelMap.set(levelId, {
            nameEn: level.nameEn ?? null,
            sampleImageKeys: Array.isArray(level.sampleImageKeys) ? level.sampleImageKeys : [],
          });
        }
      } else if (
        this.coursewareLevelMapper &&
        typeof this.coursewareLevelMapper.findById === 'function'
      ) {
        await Promise.all(
          levelIdList.map(async (levelId) => {
            const level = await this.safeOptionalLoad(
              () => this.coursewareLevelMapper.findById(levelId),
              null
            );
            if (level) {
              levelMap.set(levelId, {
                nameEn: level.nameEn ?? null,
                sampleImageKeys: Array.isArray(level.sampleImageKeys) ? level.sampleImageKeys : [],
              });
            }
          })
        );
      }
    }

    const buildMaterial = (key: string): CellMaterial | null => {
      const list = bindingsByKey.get(key);
      if (!list || list.length === 0) {
        return null;
      }
      const coursewares: CalendarCellCoursewareDto[] = list.map((binding) => {
        const cw = coursewareMap.get(binding.coursewareId);
        const levelId = binding.currentLevelId ?? null;
        const level = levelId ? levelMap.get(levelId) : undefined;
        return {
          coursewareId: binding.coursewareId,
          title: cw?.title ?? null,
          coverKey: cw?.coverKey ?? null,
          levelId,
          levelNameEn: level?.nameEn ?? null,
          sampleImageKeys: level?.sampleImageKeys ?? [],
          processNote: binding.processNote ?? '',
        };
      });
      const primary = list[0];
      const firstCourseware = coursewares[0];
      return {
        processNote: primary.processNote ?? null,
        coursewareTitle: firstCourseware.title,
        coursewareUrl: firstCourseware.coverKey,
        coursewares,
      };
    };

    for (const sid of uniqueStudents) {
      const material = buildMaterial(`STUDENT:${sid}`);
      if (material) {
        studentMaterials.set(sid, material);
      }
    }
    for (const cid of uniqueClasses) {
      const material = buildMaterial(`CLASS:${cid}`);
      if (material) {
        classMaterials.set(cid, material);
      }
    }

    return { studentMaterials, classMaterials };
  }

  private computeCellLessonTelemetry(params: {
    lesson: TimeslotRecord;
    nowMs: number;
    actor: SchedulingActorContext;
    ownerMonitorId: string | null;
    anomaliesByTimeslot: Map<string, AttendanceAnomalyRecord[]>;
    ticketsMap: Map<string, SubstitutionTicketRecord>;
  }): {
    lessonStartAtIso: string | null;
    attendanceMark: DispatchAttendanceMark | null;
    isNearUnder3h: boolean;
    canAnomalyRefund: boolean;
  } {
    const { lesson, nowMs, actor, ownerMonitorId, anomaliesByTimeslot, ticketsMap } = params;
    const startDate =
      lesson.lessonStartAt ??
      (lesson.lessonDate && lesson.slotStartAt
        ? TimeSlotClock.computeSlot30m(lesson.lessonDate, lesson.slotStartAt).lessonStartAt
        : null);
    const startMs = startDate ? startDate.getTime() : null;
    const lessonStartAtIso = startDate ? startDate.toISOString() : null;

    const tsAnomalies = anomaliesByTimeslot.get(lesson.id) ?? [];
    const ticket = ticketsMap.get(lesson.id) ?? null;

    let attendanceMark: DispatchAttendanceMark | null = null;
    for (const anom of tsAnomalies) {
      if (ATTENDANCE_MARK_ANOMALIES.has(anom.anomalyType)) {
        attendanceMark = anom.anomalyType as DispatchAttendanceMark;
        break;
      }
    }

    const isWindowNearUnder3h =
      startMs !== null &&
      startMs - nowMs <= THREE_HOURS_MS &&
      startMs - nowMs >= -ONE_HOUR_MS;
    const hasTicketUnder3h = ticket?.isUnder3h === true;
    const hasAnomalyUnder3h = tsAnomalies.some((a) => a.timeWindowBucket === 'UNDER_3H');
    const isNearUnder3h = isWindowNearUnder3h || hasTicketUnder3h || hasAnomalyUnder3h;

    const canAnomalyRefund =
      lesson.status === 'COMPLETED' &&
      (actor.role === 'ADMIN' ||
        actor.accountId === lesson.holderAccountId ||
        (actor.role === 'MONITOR' &&
          Boolean(actor.monitorProfileId) &&
          ownerMonitorId === actor.monitorProfileId));

    return {
      lessonStartAtIso,
      attendanceMark,
      isNearUnder3h,
      canAnomalyRefund,
    };
  }

  private buildDateEffectivePriceMap(
    dates: string[],
    scheduleCtx: TeacherScheduleContext | null
  ): Record<string, number> | undefined {
    if (!scheduleCtx) {
      return undefined;
    }
    const map: Record<string, number> = {};
    let hasAny = false;
    for (const lessonDate of dates) {
      const effectivePrice =
        scheduleCtx.pendingPriceSchedule &&
        lessonDate >= scheduleCtx.pendingPriceSchedule.effectiveDate
          ? scheduleCtx.pendingPriceSchedule.toPricePoints
          : scheduleCtx.currentPricePoints;
      if (effectivePrice !== null && effectivePrice !== undefined) {
        map[lessonDate] = effectivePrice;
        hasAny = true;
      }
    }
    return hasAny ? map : undefined;
  }

  private async assertMonitorStudentScope(
    studentProfileId: string,
    actor: SchedulingActorContext
  ): Promise<{ status: string }> {
    const profile = await this.studentProfileMapper.findById(studentProfileId);
    if (!profile) {
      throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
    }

    if (profile.status === 'UNBOUND') {
      if (!actor.monitorProfileId || profile.trialOwnerMonitorId !== actor.monitorProfileId) {
        throw new ApiError(
          'Access denied to trial student profile',
          403,
          'PROFILE_ACCESS_DENIED'
        );
      }
      return { status: profile.status };
    }

    if (!actor.monitorProfileId) {
      throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
    }
    const monitorProfile = await this.monitorProfileMapper.findById(actor.monitorProfileId);
    if (!monitorProfile || monitorProfile.status === 'RESIGNED') {
      throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
    }
    const hasAccess = await this.studentProfileMapper.hasMonitorDynamicAccess(
      actor.monitorProfileId,
      monitorProfile.accountId,
      studentProfileId
    );
    if (!hasAccess) {
      throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
    }
    return { status: profile.status };
  }

  private isGroupLessonWithinMembership(
    lesson: TimeslotRecord,
    membershipsByClassId: Map<string, StudentGroupMembershipSummary[]>
  ): { included: boolean; isArchivedReadOnly: boolean } {
    if (!lesson.classId) {
      return { included: false, isArchivedReadOnly: false };
    }
    const classMemberships = membershipsByClassId.get(lesson.classId) ?? [];
    if (classMemberships.length === 0) {
      return { included: false, isArchivedReadOnly: false };
    }
    const lessonStartMs = lesson.lessonStartAt
      ? new Date(lesson.lessonStartAt).getTime()
      : lesson.lessonDate && lesson.slotStartAt
        ? TimeSlotClock.computeSlot30m(lesson.lessonDate, lesson.slotStartAt).lessonStartAt.getTime()
        : null;
    const matched = classMemberships.find((m) => {
      if (lessonStartMs === null || !Number.isFinite(lessonStartMs)) {
        return true;
      }
      if (m.boundAt && lessonStartMs < new Date(m.boundAt).getTime()) {
        return false;
      }
      if (m.unboundAt && lessonStartMs >= new Date(m.unboundAt).getTime()) {
        return false;
      }
      return true;
    });
    if (!matched) {
      return { included: false, isArchivedReadOnly: false };
    }
    return {
      included: true,
      isArchivedReadOnly: matched.status === 'CLASS_ARCHIVED_READONLY',
    };
  }

  private async loadStudentConflictSlotKeys(
    studentProfileId: string,
    weekStartDate: string,
    weekEndDate: string
  ): Promise<Set<string>> {
    const [oneOnOneLessons, memberships] = await Promise.all([
      this.timeslotMapper.findStudent1v1LessonsInRange(
        studentProfileId,
        weekStartDate,
        weekEndDate
      ),
      typeof this.classStudentMapper.listStudentGroupMemberships === 'function'
        ? this.classStudentMapper.listStudentGroupMemberships(studentProfileId)
        : this.classStudentMapper
            .listActiveClassIdsByStudent(studentProfileId)
            .then((ids): StudentGroupMembershipSummary[] =>
              ids.map((classId) => ({
                classId,
                status: 'ACTIVE',
                boundAt: null,
                unboundAt: null,
              }))
            ),
    ]);

    const membershipsByClassId = new Map<string, StudentGroupMembershipSummary[]>();
    for (const m of memberships) {
      const list = membershipsByClassId.get(m.classId);
      if (list) {
        list.push(m);
      } else {
        membershipsByClassId.set(m.classId, [m]);
      }
    }
    const memberClassIds = [...membershipsByClassId.keys()];
    const rawGroupLessons =
      memberClassIds.length > 0
        ? await this.timeslotMapper.findGroupLessonsByClassIdsInRange(
            memberClassIds,
            weekStartDate,
            weekEndDate
          )
        : [];

    const keys = new Set<string>();
    for (const lesson of oneOnOneLessons) {
      if (lesson.lessonDate && lesson.slotStartAt) {
        keys.add(`${lesson.lessonDate}|${lesson.slotStartAt}`);
      }
    }
    for (const lesson of rawGroupLessons) {
      const { included } = this.isGroupLessonWithinMembership(lesson, membershipsByClassId);
      if (!included || !lesson.lessonDate || !lesson.slotStartAt) {
        continue;
      }
      keys.add(`${lesson.lessonDate}|${lesson.slotStartAt}`);
      const nextIdx = TimeSlotClock.hmToSlotIndex(lesson.slotStartAt) + 1;
      if (nextIdx <= GRID_MAX_SLOT_INDEX) {
        keys.add(`${lesson.lessonDate}|${TimeSlotClock.slotIndexToHm(nextIdx)}`);
      }
    }
    return keys;
  }

  async getTeacherWeekGrid(
    params: {
      teacherId: string;
      cycleOffset?: number;
      weekIndex?: number;
      anchorDate?: string;
      studentProfileId?: string;
      bookingMode?: 'PARENT_TEACHER_PICK';
    },
    actor: SchedulingActorContext
  ): Promise<CalendarWeekGridDto> {
    if (actor.role === 'TEACHER' && actor.teacherProfileId !== params.teacherId) {
      throw new ApiError('Teachers can only view their own calendar', 403, 'FORBIDDEN');
    }
    if (actor.role === 'TEACHER' && params.studentProfileId) {
      throw new ApiError('Teachers cannot query student penetration conflicts', 403, 'FORBIDDEN');
    }

    const nowMs = this.now();
    const isParent = actor.role === 'PARENT';
    const window = this.resolveWeekWindow(params);
    const scheduleCtx = this.teacherScheduleQueryPort
      ? await this.teacherScheduleQueryPort.getScheduleContext(params.teacherId)
      : null;
    const isNonResponsibleMonitor =
      actor.role === 'MONITOR' &&
      (!actor.monitorProfileId || scheduleCtx?.monitorProfileId !== actor.monitorProfileId);
    const isTeacherInactive =
      scheduleCtx?.status === 'PENDING_BIND' || scheduleCtx?.status === 'RESIGNED';

    if (params.studentProfileId && actor.role === 'MONITOR') {
      await this.assertMonitorStudentScope(params.studentProfileId, actor);
    }

    const [lessons, occupancies, overrides, parentChildren, canViewParentTeacherQr] =
      await Promise.all([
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
        this.resolveCanViewParentTeacherQr(actor),
      ]);

    const ownedChildIds = isParent ? new Set(parentChildren.map((s) => s.id)) : null;
    if (isParent && params.studentProfileId && !ownedChildIds?.has(params.studentProfileId)) {
      throw new ApiError('Student profile does not belong to current parent', 403, 'FORBIDDEN');
    }

    const studentConflictSlotKeys = params.studentProfileId
      ? await this.loadStudentConflictSlotKeys(
          params.studentProfileId,
          window.weekStartDate,
          window.weekEndDate
        )
      : new Set<string>();

    const classIds = isParent
      ? []
      : [
          ...new Set(lessons.map((l) => l.classId).filter((id): id is string => Boolean(id))),
        ];
    const classMap = new Map<
      string,
      { shortName: string; name: string; monitorProfileId: string }
    >();
    const monitorNameMap = new Map<string, string>();

    for (const cid of classIds) {
      const cls = await this.classMapper.findById(cid);
      if (cls) {
        classMap.set(cid, {
          shortName: cls.shortName,
          name: cls.name,
          monitorProfileId: cls.monitorProfileId,
        });
        if (!monitorNameMap.has(cls.monitorProfileId)) {
          const monitor = await this.monitorProfileMapper.findById(cls.monitorProfileId);
          if (monitor) {
            monitorNameMap.set(cls.monitorProfileId, monitor.displayName);
          }
        }
      }
    }

    const teacherIdSet = new Set<string>([params.teacherId]);
    const visibleStudentIdSet = new Set<string>();
    const visibleTimeslotIds: string[] = [];

    for (const lesson of lessons) {
      visibleTimeslotIds.push(lesson.id);
      if (lesson.originalTeacherId) teacherIdSet.add(lesson.originalTeacherId);
      if (lesson.currentTeacherId) teacherIdSet.add(lesson.currentTeacherId);
      if (lesson.slotKind !== 'GROUP') {
        const sid = lesson.actualStudentProfileId ?? lesson.studentProfileId;
        if (sid && (!isParent || ownedChildIds?.has(sid))) {
          visibleStudentIdSet.add(sid);
        }
      }
    }
    if (!isParent) {
      for (const occ of occupancies) {
        if (occ.occupancyKind === 'PRE_SCHEDULE_HOLD' && occ.holdStudentProfileId) {
          visibleStudentIdSet.add(occ.holdStudentProfileId);
        }
      }
    }

    const [
      teacherMetaMap,
      studentMetaMap,
      materials,
      anomaliesList,
      ticketsMap,
      preScheduleOrderMap,
    ] = await Promise.all([
      this.loadTeachersMetaMap([...teacherIdSet]),
      this.loadStudentsMetaMap([...visibleStudentIdSet]),
      this.loadNotesAndCourseware({
        studentIds: [...visibleStudentIdSet],
        classIds,
      }),
      visibleTimeslotIds.length > 0 &&
      typeof this.attendanceAnomalyMapper.findActiveByTimeslotIds === 'function'
        ? this.safeOptionalLoad(
            () => this.attendanceAnomalyMapper.findActiveByTimeslotIds(visibleTimeslotIds),
            []
          )
        : Promise.resolve([]),
      visibleTimeslotIds.length > 0 &&
      typeof this.substitutionTicketMapper.findLatestByTimeslotIds === 'function'
        ? this.safeOptionalLoad(
            () => this.substitutionTicketMapper.findLatestByTimeslotIds(visibleTimeslotIds),
            new Map<string, SubstitutionTicketRecord>()
          )
        : Promise.resolve(new Map<string, SubstitutionTicketRecord>()),
      this.loadPreScheduleOrdersByIds(occupancies),
    ]);

    const anomaliesByTimeslot = new Map<string, AttendanceAnomalyRecord[]>();
    for (const anom of anomaliesList) {
      const list = anomaliesByTimeslot.get(anom.timeslotId);
      if (list) {
        list.push(anom);
      } else {
        anomaliesByTimeslot.set(anom.timeslotId, [anom]);
      }
    }

    const parentMonitorByLessonId = new Map<
      string,
      { monitorProfileId: string; monitorWechatQrKey: string | null } | null
    >();
    if (isParent && ownedChildIds) {
      const monitorQrCache = new Map<
        string,
        { monitorProfileId: string; monitorWechatQrKey: string | null } | null
      >();
      const resolveMonitorQr = async (
        monitorProfileId: string | null | undefined
      ): Promise<{ monitorProfileId: string; monitorWechatQrKey: string | null } | null> => {
        if (!monitorProfileId) return null;
        if (monitorQrCache.has(monitorProfileId)) {
          return monitorQrCache.get(monitorProfileId) ?? null;
        }
        const monitor = await this.safeOptionalLoad(
          () => this.monitorProfileMapper.findById(monitorProfileId),
          null
        );
        const resolved = monitor
          ? { monitorProfileId: monitor.id, monitorWechatQrKey: monitor.wechatQrKey }
          : null;
        monitorQrCache.set(monitorProfileId, resolved);
        return resolved;
      };

      for (const lesson of lessons) {
        const targetStudentId = lesson.actualStudentProfileId ?? lesson.studentProfileId ?? '';
        if (lesson.slotKind === 'GROUP' || !ownedChildIds.has(targetStudentId)) {
          continue;
        }
        const lockTeacherId =
          lesson.originalTeacherId ?? lesson.currentTeacherId ?? params.teacherId;
        const lockTeacherMeta = teacherMetaMap.get(lockTeacherId);
        const monitorProfileId =
          lockTeacherMeta?.monitorProfileId ??
          (lockTeacherId === params.teacherId ? (scheduleCtx?.monitorProfileId ?? null) : null);
        parentMonitorByLessonId.set(lesson.id, await resolveMonitorQr(monitorProfileId));
      }
    }

    const lessonMap = new Map<string, TimeslotRecord>();
    for (const lesson of lessons) {
      if (lesson.lessonDate && lesson.slotStartAt) {
        lessonMap.set(`${lesson.lessonDate}|${lesson.slotStartAt}`, lesson);
      }
    }

    const pendingTicketIdByLesson = new Map<string, string>();
    if (isParent && ownedChildIds) {
      for (const lesson of lessons) {
        const targetStudentId = lesson.actualStudentProfileId ?? lesson.studentProfileId ?? '';
        if (
          lesson.slotKind !== 'GROUP' &&
          ownedChildIds.has(targetStudentId) &&
          lesson.leaveState === 'PENDING_REASSIGN'
        ) {
          const pendingTicket = await this.substitutionTicketMapper.findActiveByTimeslotId(
            lesson.id
          );
          if (pendingTicket) {
            pendingTicketIdByLesson.set(lesson.id, pendingTicket.id);
          }
        }
      }
    }

    const holdMap = new Map<string, TeacherSlotOccupancyRecord>();
    for (const occ of occupancies) {
      if (occ.occupancyKind === 'RENEWAL_HOLD' || occ.occupancyKind === 'PRE_SCHEDULE_HOLD') {
        holdMap.set(`${occ.lessonDate}|${occ.slotStartAt}`, occ);
      }
    }

    const overrideMap = new Map<string, SlotOverrideRecord>();
    for (const ov of overrides) {
      overrideMap.set(`${ov.lessonDate}|${ov.slotStartAt}`, ov);
    }

    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(nowMs));
    const buildOpenOrPenetratedCell = (
      lessonDate: string,
      slotStartAt: string,
      slotEndAt: string,
      key: string,
      isTempOpen: boolean,
      isWithinParentWindow: boolean
    ): CalendarGridCellDto => {
      if (params.bookingMode === 'PARENT_TEACHER_PICK' && !isWithinParentWindow) {
        return {
          lessonDate,
          slotStartAt,
          slotEndAt,
          color: this.resolveExpiredEmptyColor('GRAY_OFF', lessonDate, slotStartAt, nowMs),
          spanRows: 1,
          isReadOnly: true,
        };
      }
      if (
        params.studentProfileId &&
        isWithinParentWindow &&
        studentConflictSlotKeys.has(key)
      ) {
        return {
          lessonDate,
          slotStartAt,
          slotEndAt,
          color: this.resolveExpiredEmptyColor('GRAY_OFF', lessonDate, slotStartAt, nowMs),
          spanRows: 1,
          conflictReason: 'CHILD_CONFLICT',
          isReadOnly: true,
        };
      }
      const color = this.resolveExpiredEmptyColor('GREEN_OPEN', lessonDate, slotStartAt, nowMs);
      return {
        lessonDate,
        slotStartAt,
        slotEndAt,
        color,
        spanRows: 1,
        isTempOpen,
        ...(isParent
          ? { isReadOnly: false }
          : isTeacherInactive && color === 'GREEN_OPEN'
            ? { isReadOnly: true }
            : {}),
      };
    };

    const days = window.dates.map((lessonDate) => {
      const weekday = TimeSlotClock.getWeekdayIso(lessonDate);
      const templateSlots = new Set(
        scheduleCtx?.weeklyTemplate[String(weekday) as keyof typeof scheduleCtx.weeklyTemplate] ?? []
      );
      const isResignedDate = Boolean(
        scheduleCtx?.resignationDate && lessonDate >= scheduleCtx.resignationDate
      );
      const diffDays = TimeSlotClock.diffDaysIsoDate(todayUtc8, lessonDate);
      const isWithinParentWindow = diffDays >= 1 && diffDays <= 7;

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

          const origTeacher = lesson.originalTeacherId
            ? (teacherMetaMap.get(lesson.originalTeacherId) ?? null)
            : null;
          const currTeacher = lesson.currentTeacherId
            ? (teacherMetaMap.get(lesson.currentTeacherId) ?? null)
            : null;
          const fallbackTeacher = teacherMetaMap.get(params.teacherId) ?? null;
          const origTeacherName =
            origTeacher?.displayName ??
            (lesson.originalTeacherId === params.teacherId
              ? (scheduleCtx?.displayName ?? null)
              : null);
          const currTeacherName =
            currTeacher?.displayName ??
            (lesson.currentTeacherId === params.teacherId
              ? (scheduleCtx?.displayName ?? null)
              : null);
          const teacherShortName =
            currTeacherName ?? origTeacherName ?? fallbackTeacher?.displayName ?? scheduleCtx?.displayName ?? null;
          const teacherClassinQrKey =
            currTeacher?.classinQrKey ??
            origTeacher?.classinQrKey ??
            fallbackTeacher?.classinQrKey ??
            null;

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
              const lockTeacherId =
                lesson.originalTeacherId ?? lesson.currentTeacherId ?? params.teacherId;
              const ownerMonitorId =
                teacherMetaMap.get(lockTeacherId)?.monitorProfileId ??
                (lockTeacherId === params.teacherId ? (scheduleCtx?.monitorProfileId ?? null) : null);
              const telemetry = this.computeCellLessonTelemetry({
                lesson,
                nowMs,
                actor,
                ownerMonitorId,
                anomaliesByTimeslot,
                ticketsMap,
              });
              const studentMeta = studentMetaMap.get(targetStudentId) ?? null;
              const material = materials.studentMaterials.get(targetStudentId) ?? null;
              const parentMonitorQr = parentMonitorByLessonId.get(lesson.id) ?? null;
              const parentCell: CalendarGridCellDto = {
                lessonDate,
                slotStartAt,
                slotEndAt: lesson.slotEndAt ?? slotEndAt,
                color,
                spanRows: 1,
                timeslotId: lesson.id,
                scheduleKind: lesson.scheduleKind,
                leaveState: lesson.leaveState ?? 'NONE',
                studentProfileId: targetStudentId,
                studentEnglishName: studentMeta?.englishName ?? null,
                studentNickname: studentMeta?.nickname ?? null,
                teacherShortName,
                originalTeacherId: lesson.originalTeacherId ?? null,
                currentTeacherId: lesson.currentTeacherId ?? null,
                originalTeacherName: origTeacherName,
                currentTeacherName: currTeacherName,
                status: lesson.status,
                lessonStartAt: telemetry.lessonStartAtIso,
                canAnomalyRefund: telemetry.canAnomalyRefund,
                attendanceMark: telemetry.attendanceMark,
                isNearUnder3h: telemetry.isNearUnder3h,
                coursewareTitle: material?.coursewareTitle ?? null,
                coursewareUrl: material?.coursewareUrl ?? null,
                processNote: material?.processNote ?? null,
                coursewares: material?.coursewares ?? [],
                studentNote: studentMeta?.studentNote ?? null,
                teacherClassinQrKey: canViewParentTeacherQr ? teacherClassinQrKey : null,
                monitorDisplayName: null,
                isReadOnly: false,
                subRole,
                monitorProfileId: parentMonitorQr?.monitorProfileId ?? null,
                monitorWechatQrKey: parentMonitorQr?.monitorWechatQrKey ?? null,
              };
              const pendingTicketId = pendingTicketIdByLesson.get(lesson.id);
              if (pendingTicketId) {
                parentCell.ticketId = pendingTicketId;
              }
              cells[slotStartAt] = parentCell;
            }
            continue;
          }

          const clsInfo = lesson.classId ? classMap.get(lesson.classId) : undefined;
          const ownerMonitorId = isGroup
            ? (clsInfo?.monitorProfileId ?? null)
            : (origTeacher?.monitorProfileId ??
              (lesson.originalTeacherId === params.teacherId
                ? (scheduleCtx?.monitorProfileId ?? null)
                : null));
          const telemetry = this.computeCellLessonTelemetry({
            lesson,
            nowMs,
            actor,
            ownerMonitorId,
            anomaliesByTimeslot,
            ticketsMap,
          });
          const isOwn =
            actor.role === 'ADMIN' ||
            (Boolean(actor.monitorProfileId) && ownerMonitorId === actor.monitorProfileId);
          const isUnder3hOrPending =
            telemetry.isNearUnder3h || lesson.leaveState === 'PENDING_REASSIGN';
          const isCrossGroupRescue =
            actor.role === 'MONITOR' && !isOwn && isUnder3hOrPending;
          const isCrossGroupMasked =
            actor.role === 'MONITOR' && isGroup && !isOwn && !isCrossGroupRescue;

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

          const targetStudentId = lesson.actualStudentProfileId ?? lesson.studentProfileId;
          const studentMeta =
            !isGroup && targetStudentId ? (studentMetaMap.get(targetStudentId) ?? null) : null;
          const material = isGroup
            ? (lesson.classId ? (materials.classMaterials.get(lesson.classId) ?? null) : null)
            : (targetStudentId ? (materials.studentMaterials.get(targetStudentId) ?? null) : null);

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
            studentProfileId: targetStudentId,
            studentEnglishName:
              isGroup || isCrossGroupMasked ? null : (studentMeta?.englishName ?? null),
            ...(isGroup || isCrossGroupMasked
              ? {}
              : { studentNickname: studentMeta?.nickname ?? null }),
            teacherShortName,
            originalTeacherId: lesson.originalTeacherId ?? null,
            currentTeacherId: lesson.currentTeacherId ?? null,
            originalTeacherName: origTeacherName,
            currentTeacherName: currTeacherName,
            status: lesson.status,
            lessonStartAt: telemetry.lessonStartAtIso,
            canAnomalyRefund: telemetry.canAnomalyRefund,
            attendanceMark: telemetry.attendanceMark,
            isNearUnder3h: telemetry.isNearUnder3h,
            coursewareTitle: isCrossGroupMasked ? null : (material?.coursewareTitle ?? null),
            coursewareUrl: isCrossGroupMasked ? null : (material?.coursewareUrl ?? null),
            processNote: isCrossGroupMasked ? null : (material?.processNote ?? null),
            coursewares: isCrossGroupMasked ? [] : (material?.coursewares ?? []),
            studentNote:
              isGroup || isCrossGroupMasked ? null : (studentMeta?.studentNote ?? null),
            teacherClassinQrKey,
            classId: lesson.classId,
            classShortName: clsInfo?.shortName ?? null,
            ...(isCrossGroupMasked || !isGroup ? {} : { className: clsInfo?.name ?? null }),
            monitorDisplayName,
            subRole,
          };
          continue;
        }

        const hold = holdMap.get(key);
        if (hold) {
          if (hold.occupancyKind === 'PRE_SCHEDULE_HOLD') {
            if (isParent) {
              cells[slotStartAt] = {
                lessonDate,
                slotStartAt,
                slotEndAt,
                color: 'GRAY_OFF',
                spanRows: 1,
                isReadOnly: true,
              };
            } else {
              const order = hold.renewalOrderId
                ? preScheduleOrderMap.get(hold.renewalOrderId)
                : undefined;
              const holdStudentEnglishName = hold.holdStudentProfileId
                ? (studentMetaMap.get(hold.holdStudentProfileId)?.englishName ?? null)
                : null;
              const holdStudentNickname = hold.holdStudentProfileId
                ? (studentMetaMap.get(hold.holdStudentProfileId)?.nickname ?? null)
                : null;
              const isResponsibleTeacherMonitor =
                actor.role === 'MONITOR' &&
                Boolean(actor.monitorProfileId) &&
                scheduleCtx?.monitorProfileId === actor.monitorProfileId;
              cells[slotStartAt] = this.buildPreScheduleHoldCell({
                lessonDate,
                slotStartAt,
                slotEndAt,
                hold,
                order,
                actor,
                studentEnglishName: holdStudentEnglishName,
                studentNickname: holdStudentNickname,
                isResponsibleTeacherMonitor,
              });
            }
            continue;
          }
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
              color: this.resolveExpiredEmptyColor('GRAY_OFF', lessonDate, slotStartAt, nowMs),
              spanRows: 1,
              isReadOnly: true,
            };
            continue;
          }
          if (override.overrideType === 'TEMP_OPEN' && !isResignedDate) {
            cells[slotStartAt] = buildOpenOrPenetratedCell(
              lessonDate,
              slotStartAt,
              slotEndAt,
              key,
              true,
              isWithinParentWindow
            );
            continue;
          }
          const color: CalendarCellColor = this.resolveExpiredEmptyColor(
            override.overrideType === 'LEAVE_UNAVAILABLE' ? 'RED_LEAVE' : 'GRAY_OFF',
            lessonDate,
            slotStartAt,
            nowMs
          );
          const isLocked = override.overrideType === 'LOCKED_UNAVAILABLE';
          const isLockedForTeacher = isLocked && actor.role === 'TEACHER';
          const isOverrideReadOnly =
            isParent ||
            (color === 'GRAY_OFF' &&
              (isNonResponsibleMonitor ||
                isTeacherInactive ||
                isResignedDate ||
                isLockedForTeacher)) ||
            (color === 'RED_LEAVE' && isTeacherInactive);
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color,
            spanRows: 1,
            ...(isLocked && !isParent ? { isLocked: true } : {}),
            ...(isOverrideReadOnly ? { isReadOnly: true } : {}),
          };
          continue;
        }

        const isOpenInTemplate = !isResignedDate && templateSlots.has(slotStartAt);
        if (isOpenInTemplate) {
          cells[slotStartAt] = buildOpenOrPenetratedCell(
            lessonDate,
            slotStartAt,
            slotEndAt,
            key,
            false,
            isWithinParentWindow
          );
        } else {
          const isGrayOffReadOnly =
            isParent || isNonResponsibleMonitor || isTeacherInactive || isResignedDate;
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color: this.resolveExpiredEmptyColor('GRAY_OFF', lessonDate, slotStartAt, nowMs),
            spanRows: 1,
            ...(isGrayOffReadOnly ? { isReadOnly: true } : {}),
          };
        }
      }

      return { lessonDate, weekday, cells };
    });

    const trimmed = this.applyBoundingBoxAndFold(
      days,
      !isParent
        ? {
            fullDayFold: true,
            emptyMinIndex: DEFAULT_EMPTY_MIN_INDEX,
            emptyMaxIndex: DEFAULT_EMPTY_MAX_INDEX,
            minVisibleSlots: STUDENT_MIN_WINDOW_SLOTS,
            foldPaddingSlots: false,
          }
        : undefined
    );

    const latestUndoableFixedBatch = isParent
      ? null
      : await this.resolveLatestUndoableFixedBatch({
          kind: 'TEACHER',
          targetId: params.teacherId,
          actor,
          nowMs,
          knownTeacherMeta: scheduleCtx
            ? {
                teacherId: scheduleCtx.teacherId,
                displayName: scheduleCtx.displayName ?? '',
                monitorProfileId: scheduleCtx.monitorProfileId,
              }
            : null,
        });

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
            ...(scheduleCtx.status !== undefined ? { status: scheduleCtx.status } : {}),
          }
        : null,
      serverNowMs: nowMs,
      dateEffectivePriceMap: this.buildDateEffectivePriceMap(window.dates, scheduleCtx),
      latestUndoableFixedBatch,
    };
  }

  private async resolveLatestUndoableFixedBatch(params: {
    kind: 'TEACHER' | 'STUDENT';
    targetId: string;
    actor: SchedulingActorContext;
    nowMs: number;
    knownTeacherMeta?: {
      teacherId: string;
      displayName: string;
      monitorProfileId: string | null;
    } | null;
  }): Promise<LatestUndoableFixedBatchDto | null> {
    const { kind, targetId, actor, nowMs, knownTeacherMeta } = params;
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR') {
      return null;
    }

    return this.safeOptionalLoad(async () => {
      const since = new Date(nowMs - BATCH_UNDO_OWNER_WINDOW_MS);
      const candidates: ScheduleBatchTaskRecord[] =
        kind === 'TEACHER'
          ? await this.scheduleBatchTaskMapper.listRecentFixedByTeacherIdSince(targetId, since, 10)
          : await this.scheduleBatchTaskMapper.listRecentFixedByStudentProfileIdSince(
              targetId,
              since,
              10
            );

      if (candidates.length === 0) {
        return null;
      }

      const teacherMetaMap = await this.loadTeachersMetaMap(
        candidates.map((c) => c.teacherId)
      );

      for (const batch of candidates) {
        if (!canInstantUndoBatch(batch)) {
          continue;
        }
        if (!batch.studentProfileId) {
          continue;
        }
        const metaFromMap = teacherMetaMap.get(batch.teacherId);
        const teacherMonitorProfileId =
          knownTeacherMeta && knownTeacherMeta.teacherId === batch.teacherId
            ? knownTeacherMeta.monitorProfileId
            : metaFromMap?.monitorProfileId ?? null;

        if (
          actor.role === 'MONITOR' &&
          (!teacherMonitorProfileId || teacherMonitorProfileId !== actor.monitorProfileId)
        ) {
          continue;
        }

        const timeslots = await this.timeslotMapper.findByScheduleBatchId(batch.id);
        if (timeslots.length === 0) {
          continue;
        }

        const scheduledIds = timeslots
          .filter((ts) => ts.status === 'SCHEDULED')
          .map((ts) => ts.id);
        const activeSubTimeslotIds = new Set<string>();
        if (scheduledIds.length > 0) {
          const latestTickets =
            await this.substitutionTicketMapper.findLatestByTimeslotIds(scheduledIds);
          for (const [tsId, ticket] of latestTickets.entries()) {
            if (ticket.status === 'PENDING_ASSIGN' || ticket.status === 'ASSIGNED') {
              activeSubTimeslotIds.add(tsId);
            }
          }
        }

        const evaluated = evaluateBatchUndoSlots({
          batch,
          timeslots,
          activeSubTimeslotIds,
          nowMs,
        });

        if (evaluated.undoable.length === 0) {
          continue;
        }

        const studentMetaMap = await this.loadStudentsMetaMap([batch.studentProfileId]);
        const studentMeta = studentMetaMap.get(batch.studentProfileId);
        const teacherDisplayName =
          (knownTeacherMeta && knownTeacherMeta.teacherId === batch.teacherId
            ? knownTeacherMeta.displayName
            : metaFromMap?.displayName) ?? '';

        return {
          batchId: batch.id,
          teacherId: batch.teacherId,
          teacherDisplayName,
          studentProfileId: batch.studentProfileId,
          studentNickname: studentMeta?.englishName ?? '',
          createdAt: batch.createdAt.toISOString(),
          expiresAt: new Date(
            batch.createdAt.getTime() + BATCH_UNDO_OWNER_WINDOW_MS
          ).toISOString(),
          originalScheduledCount: batch.scheduledCount,
          undoableCount: evaluated.undoable.length,
          skippedCount: evaluated.skippedReasons.length,
          hasUnder3h: evaluated.hasUnder3h,
          replacedRenewalOrderId: batch.replacedRenewalOrderId,
          undoableSlots: evaluated.undoable.map((ts) => ({
            timeslotId: ts.id,
            lessonDate: ts.lessonDate ?? '',
            slotStartAt: ts.slotStartAt ?? '',
            slotEndAt: ts.slotEndAt ?? '',
          })),
        };
      }

      return null;
    }, null);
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
    const nowMs = this.now();
    let studentArchivedReadOnly = false;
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
    if (actor.role === 'MONITOR') {
      const scopeResult = await this.assertMonitorStudentScope(params.studentProfileId, actor);
      studentArchivedReadOnly = scopeResult.status === 'ARCHIVED';
    }

    const isParent = actor.role === 'PARENT';
    const window = this.resolveWeekWindow(params);

    const [
      oneOnOneLessons,
      oneOnOneHolds,
      memberships,
      rawUnscheduledSummary,
      canViewParentTeacherQr,
    ] = await Promise.all([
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
      typeof this.classStudentMapper.listStudentGroupMemberships === 'function'
        ? this.classStudentMapper.listStudentGroupMemberships(params.studentProfileId)
        : this.classStudentMapper
            .listActiveClassIdsByStudent(params.studentProfileId)
            .then((ids): StudentGroupMembershipSummary[] =>
              ids.map((classId) => ({
                classId,
                status: 'ACTIVE',
                boundAt: null,
                unboundAt: null,
              }))
            ),
      typeof this.timeslotMapper.listUnscheduledSummaryByStudent === 'function'
        ? this.timeslotMapper.listUnscheduledSummaryByStudent(params.studentProfileId)
        : Promise.resolve([]),
      this.resolveCanViewParentTeacherQr(actor),
    ]);

    const membershipsByClassId = new Map<string, StudentGroupMembershipSummary[]>();
    for (const m of memberships) {
      const list = membershipsByClassId.get(m.classId);
      if (list) {
        list.push(m);
      } else {
        membershipsByClassId.set(m.classId, [m]);
      }
    }
    const memberClassIds = [...membershipsByClassId.keys()];

    const rawGroupLessons = await this.timeslotMapper.findGroupLessonsByClassIdsInRange(
      memberClassIds,
      window.weekStartDate,
      window.weekEndDate
    );

    const groupLessons: TimeslotRecord[] = [];
    const archivedReadOnlyGroupLessonIds = new Set<string>();
    for (const g of rawGroupLessons) {
      if (!g.classId) continue;
      const classMemberships = membershipsByClassId.get(g.classId) ?? [];
      if (classMemberships.length === 0) continue;

      const lessonStartMs = g.lessonStartAt
        ? g.lessonStartAt.getTime()
        : g.lessonDate && g.slotStartAt
          ? TimeSlotClock.computeSlot30m(g.lessonDate, g.slotStartAt).lessonStartAt.getTime()
          : null;

      const matched = classMemberships.find((m) => {
        if (lessonStartMs === null) {
          return true;
        }
        if (m.boundAt && lessonStartMs < m.boundAt.getTime()) {
          return false;
        }
        if (m.unboundAt && lessonStartMs >= m.unboundAt.getTime()) {
          return false;
        }
        return true;
      });

      if (!matched) continue;
      groupLessons.push(g);
      if (matched.status === 'CLASS_ARCHIVED_READONLY') {
        archivedReadOnlyGroupLessonIds.add(g.id);
      }
    }

    const allLessons = [...oneOnOneLessons, ...groupLessons];
    const teacherIdSet = new Set<string>();
    const classIdSet = new Set<string>();
    const timeslotIds: string[] = [];
    for (const l of allLessons) {
      timeslotIds.push(l.id);
      if (l.originalTeacherId) teacherIdSet.add(l.originalTeacherId);
      if (l.currentTeacherId) teacherIdSet.add(l.currentTeacherId);
      if (l.classId) classIdSet.add(l.classId);
    }

    const [
      teacherMetaMap,
      studentMetaMap,
      materials,
      anomaliesList,
      ticketsMap,
      studentPreScheduleOrderMap,
    ] = await Promise.all([
      this.loadTeachersMetaMap([...teacherIdSet]),
      this.loadStudentsMetaMap([params.studentProfileId]),
      this.loadNotesAndCourseware({
        studentIds: [params.studentProfileId],
        classIds: [...classIdSet],
      }),
      timeslotIds.length > 0 &&
      typeof this.attendanceAnomalyMapper.findActiveByTimeslotIds === 'function'
        ? this.safeOptionalLoad(
            () => this.attendanceAnomalyMapper.findActiveByTimeslotIds(timeslotIds),
            []
          )
        : Promise.resolve([]),
      timeslotIds.length > 0 &&
      typeof this.substitutionTicketMapper.findLatestByTimeslotIds === 'function'
        ? this.safeOptionalLoad(
            () => this.substitutionTicketMapper.findLatestByTimeslotIds(timeslotIds),
            new Map<string, SubstitutionTicketRecord>()
          )
        : Promise.resolve(new Map<string, SubstitutionTicketRecord>()),
      this.loadPreScheduleOrdersByIds(oneOnOneHolds),
    ]);

    const studentMeta = studentMetaMap.get(params.studentProfileId) ?? null;
    if (!studentArchivedReadOnly && studentMeta?.status === 'ARCHIVED') {
      studentArchivedReadOnly = true;
    }

    const anomaliesByTimeslot = new Map<string, AttendanceAnomalyRecord[]>();
    for (const anom of anomaliesList) {
      const list = anomaliesByTimeslot.get(anom.timeslotId);
      if (list) {
        list.push(anom);
      } else {
        anomaliesByTimeslot.set(anom.timeslotId, [anom]);
      }
    }

    const classInfoMap = new Map<string, GroupClassRecord>();
    if (classIdSet.size > 0 && typeof this.classMapper.findById === 'function') {
      for (const cid of classIdSet) {
        const cls = await this.safeOptionalLoad(() => this.classMapper.findById(cid), null);
        if (cls) {
          classInfoMap.set(cid, cls);
        }
      }
    }

    // Parent-only monitor QR contacts: strictly original teacher's monitor for own-child 1v1
    // cells and class owner's monitor for group cells. Never exposed to monitor/admin.
    const parentMonitorByLessonId = new Map<
      string,
      { monitorProfileId: string; monitorWechatQrKey: string | null } | null
    >();
    const parentMonitorByClassId = new Map<
      string,
      { monitorProfileId: string; monitorWechatQrKey: string | null } | null
    >();
    const pendingTicketIdByLesson = new Map<string, string>();

    if (isParent) {
      const monitorQrCache = new Map<
        string,
        { monitorProfileId: string; monitorWechatQrKey: string | null } | null
      >();
      const resolveMonitorQr = async (
        monitorProfileId: string | null | undefined
      ): Promise<{ monitorProfileId: string; monitorWechatQrKey: string | null } | null> => {
        if (!monitorProfileId) return null;
        if (monitorQrCache.has(monitorProfileId)) {
          return monitorQrCache.get(monitorProfileId) ?? null;
        }
        const monitor = await this.monitorProfileMapper.findById(monitorProfileId);
        const resolved = monitor
          ? { monitorProfileId: monitor.id, monitorWechatQrKey: monitor.wechatQrKey }
          : null;
        monitorQrCache.set(monitorProfileId, resolved);
        return resolved;
      };

      for (const lesson of oneOnOneLessons) {
        const lockTeacherId = lesson.originalTeacherId ?? lesson.currentTeacherId ?? null;
        let monitorProfileId: string | null = null;
        if (lockTeacherId) {
          monitorProfileId = teacherMetaMap.get(lockTeacherId)?.monitorProfileId ?? null;
        }
        parentMonitorByLessonId.set(lesson.id, await resolveMonitorQr(monitorProfileId));
      }

      for (const lesson of groupLessons) {
        const classId = lesson.classId;
        if (!classId || parentMonitorByClassId.has(classId)) continue;
        const cls = classInfoMap.get(classId) ?? null;
        parentMonitorByClassId.set(classId, await resolveMonitorQr(cls?.monitorProfileId ?? null));
      }

      for (const lesson of oneOnOneLessons) {
        if (lesson.leaveState !== 'PENDING_REASSIGN') continue;
        const ticket = await this.substitutionTicketMapper.findActiveByTimeslotId(lesson.id);
        if (ticket && ticket.status === 'PENDING_ASSIGN') {
          pendingTicketIdByLesson.set(lesson.id, ticket.id);
        }
      }
    }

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
          const origTeacher = lesson1v1.originalTeacherId
            ? (teacherMetaMap.get(lesson1v1.originalTeacherId) ?? null)
            : null;
          const currTeacher = lesson1v1.currentTeacherId
            ? (teacherMetaMap.get(lesson1v1.currentTeacherId) ?? null)
            : null;
          const ownerMonitorId = origTeacher?.monitorProfileId ?? null;
          const telemetry = this.computeCellLessonTelemetry({
            lesson: lesson1v1,
            nowMs,
            actor,
            ownerMonitorId,
            anomaliesByTimeslot,
            ticketsMap,
          });
          const material = materials.studentMaterials.get(params.studentProfileId) ?? null;

          const oneOnOneCell: CalendarGridCellDto = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color,
            spanRows: 1,
            timeslotId: lesson1v1.id,
            orderId: lesson1v1.orderId,
            scheduleKind: lesson1v1.scheduleKind,
            leaveState: lesson1v1.leaveState ?? 'NONE',
            studentProfileId: params.studentProfileId,
            studentEnglishName: studentMeta?.englishName ?? null,
            studentNickname: studentMeta?.nickname ?? null,
            teacherShortName: currTeacher?.displayName ?? origTeacher?.displayName ?? null,
            originalTeacherId: lesson1v1.originalTeacherId ?? null,
            currentTeacherId: lesson1v1.currentTeacherId ?? null,
            originalTeacherName: origTeacher?.displayName ?? null,
            currentTeacherName: currTeacher?.displayName ?? null,
            status: lesson1v1.status,
            lessonStartAt: telemetry.lessonStartAtIso,
            canAnomalyRefund: telemetry.canAnomalyRefund,
            attendanceMark: telemetry.attendanceMark,
            isNearUnder3h: telemetry.isNearUnder3h,
            coursewareTitle: material?.coursewareTitle ?? null,
            coursewareUrl: material?.coursewareUrl ?? null,
            processNote: material?.processNote ?? null,
            coursewares: material?.coursewares ?? [],
            studentNote: studentMeta?.studentNote ?? null,
            teacherClassinQrKey: canViewParentTeacherQr
              ? (currTeacher?.classinQrKey ?? origTeacher?.classinQrKey ?? null)
              : null,
          };
          if (isParent) {
            const monitorQr = parentMonitorByLessonId.get(lesson1v1.id) ?? null;
            oneOnOneCell.monitorProfileId = monitorQr?.monitorProfileId ?? null;
            oneOnOneCell.monitorWechatQrKey = monitorQr?.monitorWechatQrKey ?? null;
            const pendingTicketId = pendingTicketIdByLesson.get(lesson1v1.id);
            if (pendingTicketId) {
              oneOnOneCell.ticketId = pendingTicketId;
            }
          }
          cells[slotStartAt] = oneOnOneCell;
          continue;
        }

        const hold = holdByKey.get(key);
        if (hold) {
          if (hold.occupancyKind === 'PRE_SCHEDULE_HOLD') {
            const order = hold.renewalOrderId
              ? studentPreScheduleOrderMap.get(hold.renewalOrderId)
              : undefined;
            const holdTeacherMeta = teacherMetaMap.get(hold.teacherId);
            const isResponsibleTeacherMonitor =
              actor.role === 'MONITOR' &&
              Boolean(actor.monitorProfileId) &&
              holdTeacherMeta?.monitorProfileId === actor.monitorProfileId;
            cells[slotStartAt] = this.buildPreScheduleHoldCell({
              lessonDate,
              slotStartAt,
              slotEndAt,
              hold,
              order,
              actor,
              studentEnglishName: studentMeta?.englishName ?? null,
              studentNickname: studentMeta?.nickname ?? null,
              isResponsibleTeacherMonitor,
            });
            continue;
          }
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
          const isArchivedGroup = archivedReadOnlyGroupLessonIds.has(grp.lesson.id);
          if (!grp.isFirstHalf) {
            cells[slotStartAt] = {
              lessonDate,
              slotStartAt,
              slotEndAt,
              color: 'TEAL_GROUP',
              spanRows: 1,
              coveredByPrevSlot: true,
              ...(isArchivedGroup ? { isGroupArchivedReadOnly: true, isReadOnly: true } : {}),
            };
          } else {
            const isSubbed =
              grp.lesson.currentTeacherId &&
              grp.lesson.originalTeacherId &&
              grp.lesson.currentTeacherId !== grp.lesson.originalTeacherId;
            const origTeacher = grp.lesson.originalTeacherId
              ? (teacherMetaMap.get(grp.lesson.originalTeacherId) ?? null)
              : null;
            const currTeacher = grp.lesson.currentTeacherId
              ? (teacherMetaMap.get(grp.lesson.currentTeacherId) ?? null)
              : null;
            const cls = grp.lesson.classId ? (classInfoMap.get(grp.lesson.classId) ?? null) : null;
            const ownerMonitorId = cls?.monitorProfileId ?? null;
            const telemetry = this.computeCellLessonTelemetry({
              lesson: grp.lesson,
              nowMs,
              actor,
              ownerMonitorId,
              anomaliesByTimeslot,
              ticketsMap,
            });
            const material = grp.lesson.classId
              ? (materials.classMaterials.get(grp.lesson.classId) ?? null)
              : null;

            const groupCell: CalendarGridCellDto = {
              lessonDate,
              slotStartAt,
              slotEndAt: grp.lesson.slotEndAt ?? slotEndAt,
              color: isSubbed ? 'BLUE_SUBBED' : 'TEAL_GROUP',
              spanRows: 2,
              timeslotId: grp.lesson.id,
              classId: grp.lesson.classId,
              classShortName: cls?.shortName ?? null,
              className: cls?.name ?? null,
              teacherShortName: currTeacher?.displayName ?? origTeacher?.displayName ?? null,
              originalTeacherId: grp.lesson.originalTeacherId ?? null,
              currentTeacherId: grp.lesson.currentTeacherId ?? null,
              originalTeacherName: origTeacher?.displayName ?? null,
              currentTeacherName: currTeacher?.displayName ?? null,
              status: grp.lesson.status,
              lessonStartAt: telemetry.lessonStartAtIso,
              canAnomalyRefund: telemetry.canAnomalyRefund,
              attendanceMark: telemetry.attendanceMark,
              isNearUnder3h: telemetry.isNearUnder3h,
              coursewareTitle: material?.coursewareTitle ?? null,
              coursewareUrl: material?.coursewareUrl ?? null,
              processNote: material?.processNote ?? null,
              coursewares: material?.coursewares ?? [],
              studentNote: null,
              teacherClassinQrKey: canViewParentTeacherQr
                ? (currTeacher?.classinQrKey ?? origTeacher?.classinQrKey ?? null)
                : null,
              ...(isArchivedGroup ? { isGroupArchivedReadOnly: true, isReadOnly: true } : {}),
            };
            if (isParent) {
              const classQr = grp.lesson.classId
                ? parentMonitorByClassId.get(grp.lesson.classId) ?? null
                : null;
              groupCell.monitorProfileId = classQr?.monitorProfileId ?? null;
              groupCell.monitorWechatQrKey = classQr?.monitorWechatQrKey ?? null;
            }
            cells[slotStartAt] = groupCell;
          }
          continue;
        }

        cells[slotStartAt] = {
          lessonDate,
          slotStartAt,
          slotEndAt,
          color: this.resolveExpiredEmptyColor('GRAY_OFF', lessonDate, slotStartAt, nowMs),
          spanRows: 1,
        };
      }

      return { lessonDate, weekday, cells };
    });

    const trimmed = this.applyBoundingBoxAndFold(days, { fullDayFold: true });
    const unscheduledSummary = this.buildUnscheduledSummary(rawUnscheduledSummary);
    const latestUndoableFixedBatch = isParent
      ? null
      : await this.resolveLatestUndoableFixedBatch({
          kind: 'STUDENT',
          targetId: params.studentProfileId,
          actor,
          nowMs,
        });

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
      serverNowMs: nowMs,
      isArchivedReadOnly: studentArchivedReadOnly,
      latestUndoableFixedBatch,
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
    if (actor.role !== 'ADMIN' && actor.role !== 'MONITOR' && actor.role !== 'TEACHER') {
      throw new ApiError(
        'Only teachers, monitors or administrators can view group class grid',
        403,
        'FORBIDDEN'
      );
    }

    const cls = await this.classMapper.findById(params.classId);
    if (!cls) {
      throw new ApiError('Group class not found', 404, 'CLASS_NOT_FOUND');
    }
    const isArchivedReadOnly = cls.status === 'ARCHIVED' || cls.status === 'DISSOLVED_EARLY';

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

    if (actor.role === 'TEACHER') {
      if (!actor.teacherProfileId || !isArchivedReadOnly) {
        throw new ApiError(
          'Teachers can only view archived or dissolved group classes they taught',
          403,
          'FORBIDDEN'
        );
      }
      const isLead = cls.teacherProfileId === actor.teacherProfileId;
      const hasTaught =
        !isLead && typeof this.timeslotMapper.hasTeacherTaughtInClass === 'function'
          ? await this.timeslotMapper.hasTeacherTaughtInClass(cls.id, actor.teacherProfileId)
          : false;
      if (!isLead && !hasTaught) {
        throw new ApiError(
          'Teachers can only view archived or dissolved group classes they taught',
          403,
          'FORBIDDEN'
        );
      }
    }

    const nowMs = this.now();
    const window = this.resolveWeekWindow(params);
    const leadTeacherId = cls.teacherProfileId ?? null;

    const [
      lessons,
      holds,
      unscheduledMap,
      leadTeacherMetaMap,
      leadTeacherCtx,
      leadTemplateRecord,
      leadTeacherProfile,
      leadOverrides,
      leadOccupancies,
      leadLessons,
    ] = await Promise.all([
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
      typeof this.timeslotMapper.countUnscheduledByClasses === 'function'
        ? this.safeOptionalLoad(
            () => this.timeslotMapper.countUnscheduledByClasses([params.classId]),
            new Map<string, number>()
          )
        : Promise.resolve(new Map<string, number>()),
      leadTeacherId ? this.loadTeachersMetaMap([leadTeacherId]) : Promise.resolve(new Map()),
      leadTeacherId && this.teacherScheduleQueryPort
        ? this.safeOptionalLoad(
            () => this.teacherScheduleQueryPort!.getScheduleContext(leadTeacherId),
            null
          )
        : Promise.resolve(null),
      leadTeacherId && !isArchivedReadOnly && !this.teacherScheduleQueryPort
        ? this.safeOptionalLoad(
            () => this.teacherWeeklyTemplateMapper.findByTeacherId(leadTeacherId),
            null
          )
        : Promise.resolve(null),
      leadTeacherId && !isArchivedReadOnly && !this.teacherScheduleQueryPort
        ? this.safeOptionalLoad(() => this.teacherProfileMapper.findById(leadTeacherId), null)
        : Promise.resolve(null),
      leadTeacherId && !isArchivedReadOnly
        ? this.safeOptionalLoad(
            () =>
              this.slotOverrideMapper.findByTeacherInRange(
                leadTeacherId,
                window.weekStartDate,
                window.weekEndDate
              ),
            []
          )
        : Promise.resolve([]),
      leadTeacherId && !isArchivedReadOnly
        ? this.safeOptionalLoad(
            () =>
              this.occupancyMapper.findByTeacherInRange(
                leadTeacherId,
                window.weekStartDate,
                window.weekEndDate
              ),
            []
          )
        : Promise.resolve([]),
      leadTeacherId && !isArchivedReadOnly
        ? this.safeOptionalLoad(
            () =>
              this.timeslotMapper.findTeacherLessonsInRange(
                leadTeacherId,
                window.weekStartDate,
                window.weekEndDate
              ),
            []
          )
        : Promise.resolve([]),
    ]);

    const groupMaterials = await this.loadNotesAndCourseware({
      studentIds: [],
      classIds: [params.classId],
    });
    const classMaterial = groupMaterials.classMaterials.get(params.classId) ?? null;

    const leadTeacherMeta = leadTeacherId ? (leadTeacherMetaMap.get(leadTeacherId) ?? null) : null;
    const leadTeacherName =
      leadTeacherMeta?.displayName ??
      leadTeacherCtx?.displayName ??
      leadTeacherProfile?.displayName ??
      null;
    const leadResignationDate =
      leadTeacherCtx?.resignationDate ?? leadTeacherProfile?.resignationDate ?? null;
    const leadWeeklyTemplate: SlotsByDayMap =
      leadTeacherCtx?.weeklyTemplate ??
      leadTemplateRecord?.slotsByDay ?? {
        '1': [],
        '2': [],
        '3': [],
        '4': [],
        '5': [],
        '6': [],
        '7': [],
      };

    const leadOverrideMap = new Map<string, string>();
    for (const ov of leadOverrides) {
      leadOverrideMap.set(`${ov.lessonDate}|${ov.slotStartAt}`, ov.overrideType);
    }

    const leadBusyKeys = new Set<string>();
    for (const occ of leadOccupancies) {
      leadBusyKeys.add(`${occ.lessonDate}|${occ.slotStartAt}`);
    }
    for (const tl of leadLessons) {
      if (tl.lessonDate && tl.slotStartAt) {
        leadBusyKeys.add(`${tl.lessonDate}|${tl.slotStartAt}`);
        if (tl.slotKind === 'GROUP') {
          const nextIdx = TimeSlotClock.hmToSlotIndex(tl.slotStartAt) + 1;
          if (nextIdx <= GRID_MAX_SLOT_INDEX) {
            leadBusyKeys.add(`${tl.lessonDate}|${TimeSlotClock.slotIndexToHm(nextIdx)}`);
          }
        }
      }
    }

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
      const leadTemplateSlots = new Set<string>(
        leadWeeklyTemplate[String(weekday) as keyof SlotsByDayMap] ?? []
      );
      const isLeadResignedDate = Boolean(leadResignationDate && lessonDate >= leadResignationDate);

      const isLeadSlotOpenAndIdle = (slotHm: string): boolean => {
        if (!leadTeacherId || isArchivedReadOnly || isLeadResignedDate) {
          return false;
        }
        const k = `${lessonDate}|${slotHm}`;
        if (leadBusyKeys.has(k)) {
          return false;
        }
        const ovType = leadOverrideMap.get(k);
        if (ovType === 'LEAVE_UNAVAILABLE' || ovType === 'LOCKED_UNAVAILABLE') {
          return false;
        }
        return ovType === 'TEMP_OPEN' || leadTemplateSlots.has(slotHm);
      };

      const cells: Record<string, CalendarGridCellDto> = {};
      let skipNextColor: CalendarCellColor | null = null;

      for (const slotStartAt of ALL_GRID_SLOTS) {
        const slotIdx = TimeSlotClock.hmToSlotIndex(slotStartAt);
        const slotEndAt = TimeSlotClock.slotIndexToHm(slotIdx + 1);
        const key = `${lessonDate}|${slotStartAt}`;

        if (skipNextColor !== null) {
          const coveredColor = skipNextColor;
          skipNextColor = null;
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt,
            color: coveredColor,
            spanRows: 1,
            coveredByPrevSlot: true,
            ...(isArchivedReadOnly ? { isReadOnly: true } : {}),
          };
          continue;
        }

        const lesson = lessonByKey.get(key);
        if (lesson) {
          if (slotIdx + 1 <= GRID_MAX_SLOT_INDEX) {
            skipNextColor = 'TEAL_GROUP';
          }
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
          if (skipNextColor !== null) {
            skipNextColor = color;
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
            className: cls.name,
            leaveState: lesson.leaveState ?? 'NONE',
            status: lesson.status,
            originalTeacherId: lesson.originalTeacherId ?? null,
            currentTeacherId: lesson.currentTeacherId ?? null,
            coursewareTitle: classMaterial?.coursewareTitle ?? null,
            coursewareUrl: classMaterial?.coursewareUrl ?? null,
            processNote: classMaterial?.processNote ?? null,
            coursewares: classMaterial?.coursewares ?? [],
            ...(isArchivedReadOnly ? { isReadOnly: true, isGroupArchivedReadOnly: true } : {}),
          };
          continue;
        }

        const hold = holdByKey.get(key);
        if (hold) {
          if (slotIdx + 1 <= GRID_MAX_SLOT_INDEX) {
            skipNextColor = 'RENEWAL_HOLD';
          }
          const holdEndAt =
            slotIdx + 2 <= 48 ? TimeSlotClock.slotIndexToHm(slotIdx + 2) : slotEndAt;
          cells[slotStartAt] = {
            lessonDate,
            slotStartAt,
            slotEndAt: holdEndAt,
            color: 'RENEWAL_HOLD',
            spanRows: 2,
            orderId: hold.renewalOrderId ?? undefined,
            classId: cls.id,
            classShortName: cls.shortName,
            className: cls.name,
            isGroupHold: true,
            ...(isArchivedReadOnly ? { isReadOnly: true } : {}),
          };
          continue;
        }

        if (!isArchivedReadOnly && leadTeacherId && slotIdx + 1 <= GRID_MAX_SLOT_INDEX) {
          const nextSlotStartAt = TimeSlotClock.slotIndexToHm(slotIdx + 1);
          const nextKey = `${lessonDate}|${nextSlotStartAt}`;
          if (
            !lessonByKey.has(nextKey) &&
            !holdByKey.has(nextKey) &&
            isLeadSlotOpenAndIdle(slotStartAt) &&
            isLeadSlotOpenAndIdle(nextSlotStartAt)
          ) {
            const openColor: CalendarCellColor = this.resolveExpiredEmptyColor(
              'GREEN_OPEN',
              lessonDate,
              slotStartAt,
              nowMs
            );
            skipNextColor = openColor;
            cells[slotStartAt] = {
              lessonDate,
              slotStartAt,
              slotEndAt: TimeSlotClock.slotIndexToHm(slotIdx + 2),
              color: openColor,
              spanRows: 2,
            };
            continue;
          }
        }

        cells[slotStartAt] = {
          lessonDate,
          slotStartAt,
          slotEndAt,
          color: this.resolveExpiredEmptyColor('GRAY_OFF', lessonDate, slotStartAt, nowMs),
          spanRows: 1,
          ...(isArchivedReadOnly ? { isReadOnly: true } : {}),
        };
      }

      return { lessonDate, weekday, cells };
    });

    const trimmed = this.applyBoundingBoxAndFold(days);
    const unscheduledCount = unscheduledMap.get(cls.id) ?? 0;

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
      serverNowMs: nowMs,
      isArchivedReadOnly,
      groupMeta: {
        classId: cls.id,
        className: cls.name,
        shortName: cls.shortName,
        unscheduledCount,
        isArchivedReadOnly,
        leadTeacherId,
        leadTeacherName,
      },
    };
  }

  private resolveExpiredEmptyColor<T extends CalendarCellColor | TodayDispatchCellColor>(
    color: T,
    lessonDate: string,
    slotStartAt: string,
    nowMs: number
  ): T {
    if (
      color === 'GREEN_OPEN' &&
      TimeSlotClock.isSlotExpired(lessonDate, slotStartAt, nowMs)
    ) {
      return 'GRAY_EXPIRED' as T;
    }
    return color;
  }

  private buildEmptyCell(
    lessonDate: string,
    slotStartAt: string,
    slotEndAt: string,
    color: TodayDispatchCellColor = 'GRAY_OFF'
  ): TodayDispatchCellDto {
    return {
      lessonDate,
      slotStartAt,
      slotEndAt,
      color,
      spanRows: 1,
    };
  }

  private buildCoveredCell(
    lessonDate: string,
    slotStartAt: string,
    slotEndAt: string,
    color: TodayDispatchCellColor
  ): TodayDispatchCellDto {
    return {
      lessonDate,
      slotStartAt,
      slotEndAt,
      color,
      spanRows: 1,
      coveredByPrevSlot: true,
    };
  }

  private recordAbnormalSlot(
    state: { abnormalCount: number; earliestAbnormalSlot: string | null },
    slotStartAt: string,
    anomalyType: DispatchAnomalyType | null
  ): void {
    if (anomalyType === null) {
      return;
    }
    state.abnormalCount += 1;
    if (state.earliestAbnormalSlot === null) {
      state.earliestAbnormalSlot = slotStartAt;
    }
  }

  private buildLessonCellBase(
    targetDate: string,
    e: EnrichedDispatchLesson,
    slotStartAt: string,
    slotEndAt: string,
    color: TodayDispatchCellColor,
    spanRows: 1 | 2
  ): TodayDispatchCellDto {
    return {
      lessonDate: targetDate,
      slotStartAt,
      slotEndAt: e.lesson.slotEndAt ?? slotEndAt,
      color,
      spanRows,
      timeslotId: e.item.timeslotId,
      slotKind: e.item.slotKind,
      scheduleKind: e.item.scheduleKind ?? null,
      status: e.item.status,
      leaveState: e.item.leaveState,
      originalTeacherId: e.item.originalTeacherId,
      currentTeacherId: e.item.currentTeacherId,
      originalTeacherName: e.item.originalTeacherName ?? null,
      currentTeacherName: e.item.currentTeacherName ?? null,
      studentProfileId: e.item.studentProfileId,
      studentNickname: e.item.studentNickname ?? null,
      classId: e.item.classId,
      classShortName: e.item.classShortName ?? null,
      className: e.item.className ?? null,
      monitorProfileId: e.item.monitorProfileId,
      monitorDisplayName: e.item.monitorDisplayName,
      isCrossGroupMasked: e.item.isCrossGroupMasked,
      isCrossGroupRescue: e.item.isCrossGroupRescue,
      canAnomalyRefund: e.item.canAnomalyRefund,
      attendanceMark: e.item.attendanceMark ?? null,
      isNearUnder3h: e.item.isNearUnder3h,
      anomalyType: e.item.anomalyType,
      ticketId: e.item.ticketId ?? null,
      orderId: e.lesson.orderId,
    };
  }

  private buildEnrichedLessons(params: {
    lessons: TimeslotRecord[];
    targetDate: string;
    dayOffset: number;
    onlyAnomaly?: boolean;
    nowMs: number;
    actor: SchedulingActorContext;
    teacherMap: Map<string, DispatchTeacherMeta>;
    studentsMap: Map<string, { id: string; nickname: string }>;
    classesMap: Map<string, GroupClassRecord>;
    monitorNameMap: Map<string, string>;
    anomaliesByTimeslot: Map<string, AttendanceAnomalyRecord[]>;
    ticketsMap: Map<string, SubstitutionTicketRecord>;
  }): {
    enrichedLessons: EnrichedDispatchLesson[];
    allItems: TodayDispatchItemDto[];
    anomalies: TodayDispatchItemDto[];
  } {
    const enrichedLessons: EnrichedDispatchLesson[] = [];
    const allItems: TodayDispatchItemDto[] = [];
    const anomalies: TodayDispatchItemDto[] = [];

    for (const l of params.lessons) {
      const startMs = l.lessonStartAt ? l.lessonStartAt.getTime() : null;
      const endMs = l.lessonEndAt ? l.lessonEndAt.getTime() : null;
      const ticket = params.ticketsMap.get(l.id) ?? null;
      const tsAnomalies = params.anomaliesByTimeslot.get(l.id) ?? [];

      let attendanceMark: DispatchAttendanceMark | null = null;
      for (const anom of tsAnomalies) {
        if (ATTENDANCE_MARK_ANOMALIES.has(anom.anomalyType)) {
          attendanceMark = anom.anomalyType as DispatchAttendanceMark;
          break;
        }
      }

      const isWindowNearUnder3h =
        startMs !== null &&
        startMs - params.nowMs <= THREE_HOURS_MS &&
        startMs - params.nowMs >= -ONE_HOUR_MS;
      const hasTicketUnder3h = ticket?.isUnder3h === true;
      const hasAnomalyUnder3h = tsAnomalies.some((a) => a.timeWindowBucket === 'UNDER_3H');
      const isNearUnder3h = isWindowNearUnder3h || hasTicketUnder3h || hasAnomalyUnder3h;

      const isSubbed = Boolean(
        l.currentTeacherId && l.originalTeacherId && l.currentTeacherId !== l.originalTeacherId
      );
      const isChangedOrPending =
        l.leaveState === 'PENDING_REASSIGN' ||
        isSubbed ||
        hasTicketUnder3h ||
        hasAnomalyUnder3h ||
        Boolean(l.transferNote);

      let anomalyType: DispatchAnomalyType | null = null;
      if (params.dayOffset === -1) {
        if (attendanceMark !== null) {
          anomalyType = 'ATTENDANCE_ANOMALY';
        } else if (isNearUnder3h && isChangedOrPending) {
          anomalyType = 'EMERGENCY_RESCUE';
        }
      } else if (l.leaveState === 'PENDING_REASSIGN') {
        anomalyType =
          startMs !== null && startMs - params.nowMs <= THREE_HOURS_MS
            ? 'EMERGENCY_RESCUE'
            : 'PENDING_REASSIGN';
      } else if (
        attendanceMark !== null ||
        (l.status === 'SCHEDULED' && endMs !== null && endMs < params.nowMs)
      ) {
        anomalyType = 'ATTENDANCE_ANOMALY';
      } else if (isNearUnder3h && isChangedOrPending) {
        anomalyType = 'EMERGENCY_RESCUE';
      }

      const cls = l.classId ? (params.classesMap.get(l.classId) ?? null) : null;
      const origTeacher = l.originalTeacherId
        ? (params.teacherMap.get(l.originalTeacherId) ?? null)
        : null;
      const currTeacher = l.currentTeacherId
        ? (params.teacherMap.get(l.currentTeacherId) ?? null)
        : null;

      const ownerMonitorId =
        l.slotKind === 'GROUP'
          ? (cls?.monitorProfileId ?? null)
          : (origTeacher?.monitorProfileId ?? null);

      const isOwn =
        params.actor.role === 'ADMIN' ||
        (Boolean(params.actor.monitorProfileId) && ownerMonitorId === params.actor.monitorProfileId);

      const isUnder3hOrPending = isNearUnder3h || l.leaveState === 'PENDING_REASSIGN';
      const isCrossGroupRescue =
        params.actor.role === 'MONITOR' && !isOwn && isUnder3hOrPending && params.dayOffset >= 0;
      const isCrossGroupMasked =
        params.actor.role === 'MONITOR' &&
        l.slotKind === 'GROUP' &&
        !isOwn &&
        !isCrossGroupRescue;

      const canAnomalyRefund =
        l.status === 'COMPLETED' &&
        (params.actor.role === 'ADMIN' ||
          params.actor.accountId === l.holderAccountId ||
          (params.actor.role === 'MONITOR' &&
            Boolean(params.actor.monitorProfileId) &&
            ownerMonitorId === params.actor.monitorProfileId));

      const studentId =
        l.slotKind === 'ONE_ON_ONE' ? (l.actualStudentProfileId ?? l.studentProfileId) : null;
      const studentNickname = studentId ? (params.studentsMap.get(studentId)?.nickname ?? null) : null;

      const rawClassShortName = cls?.shortName ?? null;
      const classShortName = isCrossGroupMasked
        ? rawClassShortName
          ? rawClassShortName.startsWith('[G]')
            ? rawClassShortName
            : `[G] ${rawClassShortName}`
          : '[G]'
        : rawClassShortName;
      const className = isCrossGroupMasked ? null : (cls?.name ?? null);
      const monitorDisplayName = isCrossGroupMasked
        ? null
        : ownerMonitorId
          ? (params.monitorNameMap.get(ownerMonitorId) ?? null)
          : null;

      const item: TodayDispatchItemDto = {
        timeslotId: l.id,
        lessonDate: l.lessonDate ?? params.targetDate,
        slotStartAt: l.slotStartAt ?? '00:00',
        slotEndAt: l.slotEndAt ?? '00:30',
        lessonStartAt: l.lessonStartAt ?? null,
        lessonEndAt: l.lessonEndAt ?? null,
        slotKind: l.slotKind,
        status: l.status,
        leaveState: l.leaveState ?? 'NONE',
        originalTeacherId: l.originalTeacherId ?? null,
        currentTeacherId: l.currentTeacherId ?? null,
        studentProfileId: studentId,
        classId: l.classId,
        monitorProfileId: ownerMonitorId,
        monitorDisplayName,
        anomalyType,
        originalTeacherName: origTeacher?.displayName ?? null,
        currentTeacherName: currTeacher?.displayName ?? null,
        studentNickname,
        classShortName,
        className,
        scheduleKind: l.scheduleKind ?? null,
        attendanceMark,
        isNearUnder3h,
        ticketId: ticket?.id ?? null,
        isCrossGroupMasked,
        isCrossGroupRescue,
        canAnomalyRefund,
      };

      enrichedLessons.push({ lesson: l, item, studentId, cls, isOwn });
      if (anomalyType) {
        anomalies.push(item);
      }
      if (!params.onlyAnomaly || anomalyType !== null) {
        allItems.push(item);
      }
    }

    return { enrichedLessons, allItems, anomalies };
  }

  private buildTeacherColumns(params: {
    selectedTeachers: DispatchTeacherMeta[];
    managedTeacherIdSet: Set<string>;
    scope: DispatchScope;
    targetDate: string;
    targetWeekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
    nowMs: number;
    actor: SchedulingActorContext;
    templatesMap: Map<string, SlotsByDayMap>;
    weeklyBookedMap: Map<string, number>;
    monitorNameMap: Map<string, string>;
    teacherLessonMap: Map<string, EnrichedDispatchLesson>;
    teacherHoldMap: Map<string, TeacherSlotOccupancyRecord>;
    overrideMap: Map<string, SlotOverrideRecord>;
    studentsMap: Map<string, { id: string; nickname: string }>;
    classesMap: Map<string, GroupClassRecord>;
  }): TodayDispatchTeacherColumnDto[] {
    const columns: TodayDispatchTeacherColumnDto[] = [];

    for (const t of params.selectedTeachers) {
      const isManagedByActor = params.managedTeacherIdSet.has(t.id);
      if (params.scope === 'MANAGED' && params.actor.role === 'MONITOR' && !isManagedByActor) {
        continue;
      }

      const tpl = params.templatesMap.get(t.id);
      const templateSlots = new Set(
        tpl ? (tpl[String(params.targetWeekday) as keyof SlotsByDayMap] ?? []) : []
      );
      const isResignedDate = Boolean(t.resignationDate && params.targetDate >= t.resignationDate);

      const cells: Record<string, TodayDispatchCellDto> = {};
      let skipNextAsGroupColor: TodayDispatchCellColor | null = null;
      const abnormalState = { abnormalCount: 0, earliestAbnormalSlot: null as string | null };

      for (const slotStartAt of ALL_GRID_SLOTS) {
        const slotEndAt = TimeSlotClock.slotIndexToHm(TimeSlotClock.hmToSlotIndex(slotStartAt) + 1);
        const key = `${t.id}|${slotStartAt}`;

        if (skipNextAsGroupColor !== null) {
          cells[slotStartAt] = this.buildCoveredCell(
            params.targetDate,
            slotStartAt,
            slotEndAt,
            skipNextAsGroupColor
          );
          skipNextAsGroupColor = null;
          continue;
        }

        const e = params.teacherLessonMap.get(key);
        if (e) {
          let color: TodayDispatchCellColor;
          if (e.lesson.currentTeacherId === t.id && e.lesson.originalTeacherId !== t.id) {
            color = 'PURPLE_SUB_COVER';
          } else if (e.lesson.originalTeacherId === t.id && e.lesson.currentTeacherId !== t.id) {
            color = 'BLUE_SUBBED';
          } else if (e.lesson.leaveState === 'PENDING_REASSIGN') {
            color = 'RED_LEAVE_PENDING';
          } else if (e.lesson.slotKind === 'GROUP') {
            color = 'TEAL_GROUP';
          } else if (e.lesson.scheduleKind === 'FIXED') {
            color = 'ORANGE_FIXED';
          } else {
            color = 'YELLOW_TEMP';
          }

          const isGroup = e.lesson.slotKind === 'GROUP';
          if (isGroup) {
            skipNextAsGroupColor = color;
          }

          cells[slotStartAt] = this.buildLessonCellBase(
            params.targetDate,
            e,
            slotStartAt,
            slotEndAt,
            color,
            isGroup ? 2 : 1
          );
          this.recordAbnormalSlot(abnormalState, slotStartAt, e.item.anomalyType);
          continue;
        }

        const hold = params.teacherHoldMap.get(key);
        if (hold) {
          const isGroupHold = hold.holdClassId !== null;
          const holdStudentNickname = hold.holdStudentProfileId
            ? (params.studentsMap.get(hold.holdStudentProfileId)?.nickname ?? null)
            : null;
          const holdClass = hold.holdClassId
            ? (params.classesMap.get(hold.holdClassId) ?? null)
            : null;
          const isHoldMasked =
            params.actor.role === 'MONITOR' &&
            isGroupHold &&
            (!holdClass || holdClass.monitorProfileId !== params.actor.monitorProfileId);
          cells[slotStartAt] = {
            lessonDate: params.targetDate,
            slotStartAt,
            slotEndAt,
            color: 'RENEWAL_HOLD',
            spanRows: 1,
            orderId: hold.renewalOrderId ?? null,
            studentProfileId: hold.holdStudentProfileId,
            studentNickname: holdStudentNickname,
            classId: hold.holdClassId,
            classShortName: holdClass
              ? isHoldMasked
                ? holdClass.shortName.startsWith('[G]')
                  ? holdClass.shortName
                  : `[G] ${holdClass.shortName}`
                : holdClass.shortName
              : null,
            className: isHoldMasked ? null : (holdClass?.name ?? null),
            isCrossGroupMasked: isHoldMasked,
            isGroupHold,
          };
          continue;
        }

        const ov = params.overrideMap.get(key);
        if (ov) {
          let color: TodayDispatchCellColor = 'GRAY_OFF';
          if (ov.overrideType === 'LEAVE_UNAVAILABLE') {
            color = 'RED_LEAVE';
          } else if (ov.overrideType === 'LOCKED_UNAVAILABLE') {
            color = 'GRAY_LOCKED';
          } else if (ov.overrideType === 'TEMP_OPEN') {
            color = isResignedDate ? 'GRAY_OFF' : 'GREEN_OPEN';
          }
          cells[slotStartAt] = this.buildEmptyCell(
            params.targetDate,
            slotStartAt,
            slotEndAt,
            this.resolveExpiredEmptyColor(color, params.targetDate, slotStartAt, params.nowMs)
          );
          continue;
        }

        const isTemplateOpen = !isResignedDate && templateSlots.has(slotStartAt);
        cells[slotStartAt] = this.buildEmptyCell(
          params.targetDate,
          slotStartAt,
          slotEndAt,
          this.resolveExpiredEmptyColor(
            isTemplateOpen ? 'GREEN_OPEN' : 'GRAY_OFF',
            params.targetDate,
            slotStartAt,
            params.nowMs
          )
        );
      }

      const shortName =
        (t.displayName.trim().split(/\s+/)[0] || t.displayName.trim() || t.id).slice(0, 12);

      columns.push({
        teacherId: t.id,
        displayName: t.displayName,
        shortName,
        monitorProfileId: t.monitorProfileId,
        monitorDisplayName: t.monitorProfileId
          ? (params.monitorNameMap.get(t.monitorProfileId) ?? t.monitorDisplayName ?? null)
          : null,
        priceTierPoints: t.priceTierPoints,
        weeklyBookedCount: params.weeklyBookedMap.get(t.id) ?? 0,
        isManagedByActor,
        abnormalCount: abnormalState.abnormalCount,
        earliestAbnormalSlot: abnormalState.earliestAbnormalSlot,
        cells,
      });
    }

    return columns;
  }

  private buildStudentColumns(params: {
    studentIdSet: Set<string>;
    enrichedLessons: EnrichedDispatchLesson[];
    holds: TeacherSlotOccupancyRecord[];
    scope: DispatchScope;
    actor: SchedulingActorContext;
    managedTeacherIdSet: Set<string>;
    monitorNameMap: Map<string, string>;
    studentLessonMap: Map<string, EnrichedDispatchLesson>;
    studentHoldMap: Map<string, TeacherSlotOccupancyRecord>;
    studentsMap: Map<string, { id: string; nickname: string }>;
    targetDate: string;
    nowMs: number;
  }): TodayDispatchStudentColumnDto[] {
    const columns: TodayDispatchStudentColumnDto[] = [];
    const sortedStudentIds = [...params.studentIdSet].sort();

    for (const sid of sortedStudentIds) {
      const studentLessons = params.enrichedLessons.filter(
        (e) => e.lesson.slotKind === 'ONE_ON_ONE' && e.studentId === sid
      );
      const studentHolds = params.holds.filter((h) => h.holdStudentProfileId === sid);

      if (params.scope === 'MANAGED' && params.actor.role === 'MONITOR') {
        const hasManagedActivity =
          studentLessons.some(
            (e) =>
              (e.lesson.originalTeacherId &&
                params.managedTeacherIdSet.has(e.lesson.originalTeacherId)) ||
              (e.lesson.currentTeacherId &&
                params.managedTeacherIdSet.has(e.lesson.currentTeacherId))
          ) || studentHolds.some((h) => params.managedTeacherIdSet.has(h.teacherId));
        if (!hasManagedActivity) {
          continue;
        }
      }

      const firstItem = studentLessons[0]?.item;
      const studentMonitorId = firstItem?.monitorProfileId ?? null;
      const studentMonitorName = studentMonitorId
        ? (params.monitorNameMap.get(studentMonitorId) ?? firstItem?.monitorDisplayName ?? null)
        : null;

      const cells: Record<string, TodayDispatchCellDto> = {};
      const abnormalState = { abnormalCount: 0, earliestAbnormalSlot: null as string | null };

      for (const slotStartAt of ALL_GRID_SLOTS) {
        const slotEndAt = TimeSlotClock.slotIndexToHm(TimeSlotClock.hmToSlotIndex(slotStartAt) + 1);
        const key = `${sid}|${slotStartAt}`;
        const e = params.studentLessonMap.get(key);
        if (e) {
          let color: TodayDispatchCellColor =
            e.lesson.scheduleKind === 'FIXED' ? 'ORANGE_FIXED' : 'YELLOW_TEMP';
          if (e.lesson.leaveState === 'PENDING_REASSIGN') {
            color = 'RED_LEAVE_PENDING';
          } else if (
            e.lesson.currentTeacherId &&
            e.lesson.originalTeacherId &&
            e.lesson.currentTeacherId !== e.lesson.originalTeacherId
          ) {
            color = 'BLUE_SUBBED';
          }
          cells[slotStartAt] = this.buildLessonCellBase(
            params.targetDate,
            e,
            slotStartAt,
            slotEndAt,
            color,
            1
          );
          this.recordAbnormalSlot(abnormalState, slotStartAt, e.item.anomalyType);
          continue;
        }

        const hold = params.studentHoldMap.get(key);
        if (hold) {
          cells[slotStartAt] = {
            lessonDate: params.targetDate,
            slotStartAt,
            slotEndAt,
            color: 'RENEWAL_HOLD',
            spanRows: 1,
            orderId: hold.renewalOrderId ?? null,
            studentProfileId: sid,
            studentNickname: params.studentsMap.get(sid)?.nickname ?? null,
            isGroupHold: false,
          };
          continue;
        }

        cells[slotStartAt] = this.buildEmptyCell(
          params.targetDate,
          slotStartAt,
          slotEndAt,
          this.resolveExpiredEmptyColor('GRAY_OFF', params.targetDate, slotStartAt, params.nowMs)
        );
      }

      columns.push({
        studentProfileId: sid,
        nickname: params.studentsMap.get(sid)?.nickname ?? sid,
        monitorProfileId: studentMonitorId,
        monitorDisplayName: studentMonitorName,
        abnormalCount: abnormalState.abnormalCount,
        earliestAbnormalSlot: abnormalState.earliestAbnormalSlot,
        cells,
      });
    }

    return columns;
  }

  private buildGroupClassColumns(params: {
    classIdSet: Set<string>;
    classesMap: Map<string, GroupClassRecord>;
    actor: SchedulingActorContext;
    monitorNameMap: Map<string, string>;
    classLessonMap: Map<string, EnrichedDispatchLesson>;
    classHoldMap: Map<string, TeacherSlotOccupancyRecord>;
    targetDate: string;
    nowMs: number;
  }): TodayDispatchClassColumnDto[] {
    const columns: TodayDispatchClassColumnDto[] = [];
    const sortedClassIds = [...params.classIdSet].sort();

    for (const cid of sortedClassIds) {
      const cls = params.classesMap.get(cid);
      if (!cls) continue;
      const isOwnClass =
        params.actor.role === 'ADMIN' ||
        (Boolean(params.actor.monitorProfileId) &&
          cls.monitorProfileId === params.actor.monitorProfileId);
      if (!isOwnClass) {
        continue;
      }

      const cells: Record<string, TodayDispatchCellDto> = {};
      let skipNextAsGroupColor: TodayDispatchCellColor | null = null;
      const abnormalState = { abnormalCount: 0, earliestAbnormalSlot: null as string | null };

      for (const slotStartAt of ALL_GRID_SLOTS) {
        const slotEndAt = TimeSlotClock.slotIndexToHm(TimeSlotClock.hmToSlotIndex(slotStartAt) + 1);
        const key = `${cid}|${slotStartAt}`;

        if (skipNextAsGroupColor !== null) {
          cells[slotStartAt] = this.buildCoveredCell(
            params.targetDate,
            slotStartAt,
            slotEndAt,
            skipNextAsGroupColor
          );
          skipNextAsGroupColor = null;
          continue;
        }

        const e = params.classLessonMap.get(key);
        if (e) {
          let color: TodayDispatchCellColor = 'TEAL_GROUP';
          if (e.lesson.leaveState === 'PENDING_REASSIGN') {
            color = 'RED_LEAVE_PENDING';
          } else if (
            e.lesson.currentTeacherId &&
            e.lesson.originalTeacherId &&
            e.lesson.currentTeacherId !== e.lesson.originalTeacherId
          ) {
            color = 'BLUE_SUBBED';
          }
          skipNextAsGroupColor = color;
          cells[slotStartAt] = this.buildLessonCellBase(
            params.targetDate,
            e,
            slotStartAt,
            slotEndAt,
            color,
            2
          );
          this.recordAbnormalSlot(abnormalState, slotStartAt, e.item.anomalyType);
          continue;
        }

        const hold = params.classHoldMap.get(key);
        if (hold) {
          cells[slotStartAt] = {
            lessonDate: params.targetDate,
            slotStartAt,
            slotEndAt,
            color: 'RENEWAL_HOLD',
            spanRows: 1,
            orderId: hold.renewalOrderId ?? null,
            classId: cid,
            classShortName: cls.shortName,
            className: cls.name,
            isGroupHold: true,
          };
          continue;
        }

        cells[slotStartAt] = this.buildEmptyCell(
          params.targetDate,
          slotStartAt,
          slotEndAt,
          this.resolveExpiredEmptyColor('GRAY_OFF', params.targetDate, slotStartAt, params.nowMs)
        );
      }

      columns.push({
        classId: cid,
        shortName: cls.shortName,
        name: cls.name,
        monitorProfileId: cls.monitorProfileId,
        monitorDisplayName: params.monitorNameMap.get(cls.monitorProfileId) ?? null,
        isOwnClass: true,
        abnormalCount: abnormalState.abnormalCount,
        earliestAbnormalSlot: abnormalState.earliestAbnormalSlot,
        cells,
      });
    }

    return columns;
  }

  private computeVisibleTimeSlots(
    allVisibleColumns: Array<{ cells: Record<string, TodayDispatchCellDto> }>
  ): string[] {
    let minIdx = Number.POSITIVE_INFINITY;
    let maxIdx = Number.NEGATIVE_INFINITY;

    for (let i = GRID_MIN_SLOT_INDEX; i <= GRID_MAX_SLOT_INDEX; i += 1) {
      const hm = TimeSlotClock.slotIndexToHm(i);
      const hasNonGray = allVisibleColumns.some((col) => {
        const cell = col.cells[hm];
        return Boolean(cell && cell.color !== 'GRAY_OFF' && cell.color !== 'GRAY_EXPIRED');
      });
      if (hasNonGray) {
        if (i < minIdx) minIdx = i;
        if (i > maxIdx) maxIdx = i;
      }
    }

    const visibleTimeSlots: string[] = [];
    if (!Number.isFinite(minIdx) || !Number.isFinite(maxIdx)) {
      for (let i = DISPATCH_DEFAULT_MIN_INDEX; i <= DISPATCH_DEFAULT_MAX_INDEX; i += 1) {
        visibleTimeSlots.push(TimeSlotClock.slotIndexToHm(i));
      }
      return visibleTimeSlots;
    }

    const paddedMin = Math.max(GRID_MIN_SLOT_INDEX, minIdx - 1);
    const paddedMax = Math.min(GRID_MAX_SLOT_INDEX, maxIdx + 1);
    for (let i = paddedMin; i <= paddedMax; i += 1) {
      visibleTimeSlots.push(TimeSlotClock.slotIndexToHm(i));
    }
    return visibleTimeSlots;
  }

  async getTodayDispatch(
    params: {
      dayOffset: number;
      viewMode: 'TEACHER' | 'STUDENT_CLASS';
      scope?: DispatchScope;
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

    const scope: DispatchScope = params.scope ?? 'MANAGED';
    const nowMs = this.now();
    const utc8Date = new Date(nowMs + UTC8_OFFSET_MS);
    const todayUtc8 = utc8Date.toISOString().slice(0, 10);
    const serverNowHm = utc8Date.toISOString().slice(11, 16);
    const serverNowUtc8 = `${utc8Date.toISOString().slice(0, 19)}+08:00`;
    const targetDate = TimeSlotClock.addDaysIsoDate(todayUtc8, params.dayOffset);
    const targetWeekday = TimeSlotClock.getWeekdayIso(targetDate);
    const weekStartDate = TimeSlotClock.addDaysIsoDate(targetDate, -(targetWeekday - 1));
    const weekEndDate = TimeSlotClock.addDaysIsoDate(weekStartDate, 6);

    const [lessons, allTeachers, holds] = await Promise.all([
      this.timeslotMapper.findLessonsByDateForDispatch(targetDate),
      typeof this.teacherProfileMapper.findAllWithDetails === 'function'
        ? this.teacherProfileMapper.findAllWithDetails()
        : Promise.resolve([]),
      typeof this.occupancyMapper.findHoldsByDate === 'function'
        ? this.occupancyMapper.findHoldsByDate(targetDate)
        : Promise.resolve([]),
    ]);

    const lessonTeacherIds = new Set<string>();
    const studentIdSet = new Set<string>();
    const classIdSet = new Set<string>();
    const timeslotIds: string[] = [];

    for (const l of lessons) {
      timeslotIds.push(l.id);
      if (l.originalTeacherId) lessonTeacherIds.add(l.originalTeacherId);
      if (l.currentTeacherId) lessonTeacherIds.add(l.currentTeacherId);
      if (l.classId) classIdSet.add(l.classId);
      if (l.slotKind === 'ONE_ON_ONE') {
        const sid = l.actualStudentProfileId ?? l.studentProfileId;
        if (sid) studentIdSet.add(sid);
      }
    }
    for (const h of holds) {
      lessonTeacherIds.add(h.teacherId);
      if (h.holdStudentProfileId) studentIdSet.add(h.holdStudentProfileId);
      if (h.holdClassId) classIdSet.add(h.holdClassId);
    }

    const teacherMap = new Map<string, DispatchTeacherMeta>();
    const selectedTeachers: DispatchTeacherMeta[] = [];

    for (const t of allTeachers) {
      if (t.status === 'ACTIVE' || t.status === 'RESIGNING' || lessonTeacherIds.has(t.id)) {
        const meta: DispatchTeacherMeta = {
          id: t.id,
          displayName: t.displayName,
          monitorProfileId: t.monitorProfileId ?? null,
          monitorDisplayName: t.monitorDisplayName ?? null,
          priceTierPoints: t.priceTierPoints ?? null,
          resignationDate: t.resignationDate ?? null,
        };
        teacherMap.set(t.id, meta);
        selectedTeachers.push(meta);
      }
    }
    for (const tid of [...lessonTeacherIds].sort()) {
      if (!teacherMap.has(tid)) {
        const fallback: DispatchTeacherMeta = {
          id: tid,
          displayName: tid,
          monitorProfileId: null,
          monitorDisplayName: null,
          priceTierPoints: null,
          resignationDate: null,
        };
        teacherMap.set(tid, fallback);
        selectedTeachers.push(fallback);
      }
    }

    const teacherIds = selectedTeachers.map((t) => t.id);
    const [
      templatesMap,
      overrides,
      weeklyBookedMap,
      studentsMap,
      classesMap,
      anomaliesList,
      ticketsMap,
    ] = await Promise.all([
      typeof this.teacherWeeklyTemplateMapper.findAllByTeacherIds === 'function'
        ? this.teacherWeeklyTemplateMapper.findAllByTeacherIds(teacherIds)
        : Promise.resolve(new Map<string, SlotsByDayMap>()),
      typeof this.slotOverrideMapper.findByDateForTeachers === 'function'
        ? this.slotOverrideMapper.findByDateForTeachers(targetDate, teacherIds)
        : Promise.resolve([]),
      typeof this.timeslotMapper.countWeeklyBookedByTeachers === 'function'
        ? this.timeslotMapper.countWeeklyBookedByTeachers(teacherIds, weekStartDate, weekEndDate)
        : Promise.resolve(new Map<string, number>()),
      this.entityDisplayCacheService
        ? studentIdSet.size > 0
          ? this.entityDisplayCacheService
              .getStudentDisplayByIds([...studentIdSet])
              .then((cached) => {
                const mapped = new Map<string, { id: string; nickname: string }>();
                for (const [id, entry] of cached.entries()) {
                  mapped.set(id, { id: entry.id, nickname: entry.canonicalEnglishName });
                }
                return mapped;
              })
          : Promise.resolve(new Map<string, { id: string; nickname: string }>())
        : typeof this.studentProfileMapper.findMinimalByIds === 'function'
          ? this.studentProfileMapper.findMinimalByIds([...studentIdSet])
          : Promise.resolve(new Map<string, { id: string; nickname: string }>()),
      typeof this.classMapper.findByIds === 'function'
        ? this.classMapper.findByIds([...classIdSet])
        : Promise.resolve(new Map<string, GroupClassRecord>()),
      typeof this.attendanceAnomalyMapper.findActiveByTimeslotIds === 'function'
        ? this.attendanceAnomalyMapper.findActiveByTimeslotIds(timeslotIds)
        : Promise.resolve([]),
      typeof this.substitutionTicketMapper.findLatestByTimeslotIds === 'function'
        ? this.substitutionTicketMapper.findLatestByTimeslotIds(timeslotIds)
        : Promise.resolve(new Map<string, SubstitutionTicketRecord>()),
    ]);

    if (this.entityDisplayCacheService && classIdSet.size > 0) {
      const cachedClasses = await this.entityDisplayCacheService.getClassDisplayByIds([
        ...classIdSet,
      ]);
      for (const [cid, cached] of cachedClasses.entries()) {
        const existing = classesMap.get(cid);
        if (existing) {
          existing.name = cached.className;
        }
      }
    }

    const monitorNameMap = new Map<string, string>();
    const monitorIdSet = new Set<string>();
    for (const t of selectedTeachers) {
      if (t.monitorProfileId) {
        monitorIdSet.add(t.monitorProfileId);
        if (t.monitorDisplayName) {
          monitorNameMap.set(t.monitorProfileId, t.monitorDisplayName);
        }
      }
    }
    for (const cls of classesMap.values()) {
      if (cls.monitorProfileId) {
        monitorIdSet.add(cls.monitorProfileId);
      }
    }
    const missingMonitorIds = [...monitorIdSet].filter((mid) => !monitorNameMap.has(mid));
    if (missingMonitorIds.length > 0) {
      if (this.entityDisplayCacheService) {
        const loadedMonitors =
          await this.entityDisplayCacheService.getMonitorDisplayByIds(missingMonitorIds);
        for (const [mid, rec] of loadedMonitors.entries()) {
          monitorNameMap.set(mid, rec.displayName);
        }
      } else if (typeof this.monitorProfileMapper.findByIds === 'function') {
        const loadedMonitors = await this.monitorProfileMapper.findByIds(missingMonitorIds);
        for (const [mid, rec] of loadedMonitors.entries()) {
          monitorNameMap.set(mid, rec.displayName);
        }
      }
    }

    const anomaliesByTimeslot = new Map<string, AttendanceAnomalyRecord[]>();
    for (const anom of anomaliesList) {
      const list = anomaliesByTimeslot.get(anom.timeslotId);
      if (list) {
        list.push(anom);
      } else {
        anomaliesByTimeslot.set(anom.timeslotId, [anom]);
      }
    }

    const { enrichedLessons, allItems, anomalies } = this.buildEnrichedLessons({
      lessons,
      targetDate,
      dayOffset: params.dayOffset,
      onlyAnomaly: params.onlyAnomaly,
      nowMs,
      actor,
      teacherMap,
      studentsMap,
      classesMap,
      monitorNameMap,
      anomaliesByTimeslot,
      ticketsMap,
    });

    const managedGroupTeacherIds = new Set<string>();
    if (actor.role === 'MONITOR' && actor.monitorProfileId) {
      for (const e of enrichedLessons) {
        if (e.lesson.slotKind === 'GROUP' && e.cls?.monitorProfileId === actor.monitorProfileId) {
          if (e.lesson.originalTeacherId) managedGroupTeacherIds.add(e.lesson.originalTeacherId);
          if (e.lesson.currentTeacherId) managedGroupTeacherIds.add(e.lesson.currentTeacherId);
        }
      }
    }

    const managedTeacherIdSet = new Set<string>();
    for (const t of selectedTeachers) {
      const isManaged =
        actor.role === 'ADMIN' ||
        (Boolean(actor.monitorProfileId) &&
          (t.monitorProfileId === actor.monitorProfileId || managedGroupTeacherIds.has(t.id)));
      if (isManaged) {
        managedTeacherIdSet.add(t.id);
      }
    }

    const teacherLessonMap = new Map<string, EnrichedDispatchLesson>();
    const studentLessonMap = new Map<string, EnrichedDispatchLesson>();
    const classLessonMap = new Map<string, EnrichedDispatchLesson>();

    for (const e of enrichedLessons) {
      const hm = e.lesson.slotStartAt;
      if (!hm) continue;
      if (e.lesson.currentTeacherId) {
        teacherLessonMap.set(`${e.lesson.currentTeacherId}|${hm}`, e);
      }
      if (
        e.lesson.originalTeacherId &&
        e.lesson.originalTeacherId !== e.lesson.currentTeacherId &&
        !teacherLessonMap.has(`${e.lesson.originalTeacherId}|${hm}`)
      ) {
        teacherLessonMap.set(`${e.lesson.originalTeacherId}|${hm}`, e);
      }
      if (e.lesson.slotKind === 'ONE_ON_ONE' && e.studentId) {
        studentLessonMap.set(`${e.studentId}|${hm}`, e);
      }
      if (e.lesson.slotKind === 'GROUP' && e.lesson.classId) {
        classLessonMap.set(`${e.lesson.classId}|${hm}`, e);
      }
    }

    const teacherHoldMap = new Map<string, TeacherSlotOccupancyRecord>();
    const studentHoldMap = new Map<string, TeacherSlotOccupancyRecord>();
    const classHoldMap = new Map<string, TeacherSlotOccupancyRecord>();
    for (const h of holds) {
      teacherHoldMap.set(`${h.teacherId}|${h.slotStartAt}`, h);
      if (h.holdStudentProfileId) {
        studentHoldMap.set(`${h.holdStudentProfileId}|${h.slotStartAt}`, h);
      }
      if (h.holdClassId) {
        classHoldMap.set(`${h.holdClassId}|${h.slotStartAt}`, h);
      }
    }

    const overrideMap = new Map<string, SlotOverrideRecord>();
    for (const ov of overrides) {
      overrideMap.set(`${ov.teacherId}|${ov.slotStartAt}`, ov);
    }

    const allTeacherCols = this.buildTeacherColumns({
      selectedTeachers,
      managedTeacherIdSet,
      scope,
      targetDate,
      targetWeekday,
      nowMs,
      actor,
      templatesMap,
      weeklyBookedMap,
      monitorNameMap,
      teacherLessonMap,
      teacherHoldMap,
      overrideMap,
      studentsMap,
      classesMap,
    });
    const allStudentCols = this.buildStudentColumns({
      studentIdSet,
      enrichedLessons,
      holds,
      scope,
      actor,
      managedTeacherIdSet,
      monitorNameMap,
      studentLessonMap,
      studentHoldMap,
      studentsMap,
      targetDate,
      nowMs,
    });
    const allClassCols = this.buildGroupClassColumns({
      classIdSet,
      classesMap,
      actor,
      monitorNameMap,
      classLessonMap,
      classHoldMap,
      targetDate,
      nowMs,
    });

    const teachers = params.onlyAnomaly
      ? allTeacherCols.filter((c) => c.abnormalCount > 0)
      : allTeacherCols;
    const students = params.onlyAnomaly
      ? allStudentCols.filter((c) => c.abnormalCount > 0)
      : allStudentCols;
    const groupClasses = params.onlyAnomaly
      ? allClassCols.filter((c) => c.abnormalCount > 0)
      : allClassCols;

    const visibleTimeSlots = this.computeVisibleTimeSlots([
      ...teachers,
      ...students,
      ...groupClasses,
    ]);

    return {
      lessonDate: targetDate,
      dayOffset: params.dayOffset,
      isReadOnlyHistory: params.dayOffset === -1,
      viewMode: params.viewMode,
      serverNowUtc8,
      serverNowHm,
      serverNowMs: nowMs,
      scope,
      visibleTimeSlots,
      teachers,
      students,
      groupClasses,
      anomalies,
      items: allItems,
    };
  }

  /**
   * Computes weekly booked lesson counts and open-slot capacity for monitor-managed or all active teachers.
   */
  async getMonitorTeachersWeeklyLoad(
    weekStartDate: string | undefined,
    actor: SchedulingActorContext
  ): Promise<MonitorTeacherWeeklyLoadItem[]> {
    if (actor.role !== 'MONITOR' && actor.role !== 'ADMIN') {
      throw new ApiError(
        'Only monitors or administrators can view monitor teachers weekly load',
        403,
        'FORBIDDEN'
      );
    }

    const window = weekStartDate
      ? (() => {
          TimeSlotClock.parseIsoDate(weekStartDate);
          const dates: string[] = [];
          for (let i = 0; i < 7; i += 1) {
            dates.push(TimeSlotClock.addDaysIsoDate(weekStartDate, i));
          }
          return {
            weekStartDate,
            weekEndDate: dates[6],
            dates,
          };
        })()
      : this.resolveWeekWindow({});

    const allTeachers = await this.teacherProfileMapper.findAllWithDetails();
    const scopedTeachers = allTeachers.filter((teacher) => {
      if (teacher.status === 'RESIGNED') {
        return false;
      }
      if (
        actor.role === 'MONITOR' &&
        !actor.isPermanentMasterAdmin &&
        teacher.monitorProfileId !== actor.monitorProfileId
      ) {
        return false;
      }
      return true;
    });

    if (scopedTeachers.length === 0) {
      return [];
    }

    const teacherIds = scopedTeachers.map((t) => t.id);
    const weeklyBookedMap = await this.timeslotMapper.countWeeklyBookedByTeachers(
      teacherIds,
      window.weekStartDate,
      window.weekEndDate
    );

    return Promise.all(
      scopedTeachers.map(async (teacher) => {
        const [templateRecord, overrides] = await Promise.all([
          this.teacherWeeklyTemplateMapper.findByTeacherId(teacher.id),
          this.slotOverrideMapper.findByTeacherInRange(
            teacher.id,
            window.weekStartDate,
            window.weekEndDate
          ),
        ]);

        const overrideMap = new Map<string, string>();
        for (const ov of overrides) {
          overrideMap.set(`${ov.lessonDate}|${ov.slotStartAt}`, ov.overrideType);
        }

        const resignationDate = teacher.resignationDate ?? null;
        let weeklyCapacityCount = 0;
        for (const dateStr of window.dates) {
          if (resignationDate && dateStr >= resignationDate) {
            continue;
          }
          const weekdayKey = String(TimeSlotClock.getWeekdayIso(dateStr)) as keyof SlotsByDayMap;
          const templateSlots = new Set<string>(templateRecord?.slotsByDay?.[weekdayKey] ?? []);
          for (const hm of ALL_GRID_SLOTS) {
            const ovType = overrideMap.get(`${dateStr}|${hm}`);
            if (ovType === 'LEAVE_UNAVAILABLE' || ovType === 'LOCKED_UNAVAILABLE') {
              continue;
            }
            if (ovType === 'TEMP_OPEN' || templateSlots.has(hm)) {
              weeklyCapacityCount += 1;
            }
          }
        }

        const weeklyBookedCount = weeklyBookedMap.get(teacher.id) ?? 0;
        return {
          teacherId: teacher.id,
          displayName: teacher.displayName,
          priceTierPoints: teacher.priceTierPoints ?? null,
          status: teacher.status,
          resignationDate,
          weeklyBookedCount,
          weeklyCapacity: Math.max(weeklyCapacityCount, weeklyBookedCount),
        };
      })
    );
  }
}
