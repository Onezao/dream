/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { PriceTierMapper } from '../../db/PriceTierMapper.js';
import { SlotOverrideMapper } from '../../db/SlotOverrideMapper.js';
import {
  StudentProfileMapper,
  type AvailabilityStudentCandidateRecord,
} from '../../db/StudentProfileMapper.js';
import { TeacherPriceScheduleMapper } from '../../db/TeacherPriceScheduleMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TeacherSlotOccupancyMapper } from '../../db/TeacherSlotOccupancyMapper.js';
import { TeacherWeeklyTemplateMapper } from '../../db/TeacherWeeklyTemplateMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { WeeklyDayKey } from '../../db/TeacherWeeklyTemplateMapper.js';
import type { GroupClassRecord } from '../../types/classCourseware.types.js';
import {
  type AvailabilityBoardQuery,
  type AvailabilityBoardResult,
  type AvailabilityContextClassDto,
  type AvailabilityContextStudentDto,
  type AvailabilityContextsResult,
  type AvailabilityTeacherSummary,
  type SchedulingActorContext,
  TimeSlotClock,
} from './scheduling.types.js';

export interface AvailabilityBoardServiceDeps {
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  teacherPriceScheduleMapper?: TeacherPriceScheduleMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  timeslotMapper?: TimeslotMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  priceTierMapper?: PriceTierMapper;
  now?: () => number;
}

const GRID_MIN_SLOT_INDEX = 12; // 06:00
const GRID_MAX_SLOT_INDEX = 47; // 23:30
const MAX_BOARD_DAYS = 28;

function compareByNicknameAsc(
  a: { id: string; nickname: string },
  b: { id: string; nickname: string }
): number {
  const al = a.nickname.toLowerCase();
  const bl = b.nickname.toLowerCase();
  if (al !== bl) {
    return al < bl ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * M3D teacher availability board and role-scoped scheduling context service.
 */
export class AvailabilityBoardService {
  private readonly db?: DatabaseService;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly teacherPriceScheduleMapper: TeacherPriceScheduleMapper;
  private readonly teacherWeeklyTemplateMapper: TeacherWeeklyTemplateMapper;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly priceTierMapper: PriceTierMapper;
  private readonly now: () => number;

  constructor(deps: AvailabilityBoardServiceDeps = {}) {
    this.db = deps.db;
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(this.db);
    this.teacherPriceScheduleMapper =
      deps.teacherPriceScheduleMapper ?? new TeacherPriceScheduleMapper(this.db);
    this.teacherWeeklyTemplateMapper =
      deps.teacherWeeklyTemplateMapper ?? new TeacherWeeklyTemplateMapper(this.db);
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper(this.db);
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper(this.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(this.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(this.db);
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(this.db);
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * Computes teacher open slots, weekly booking capacity, and taught-before flags across a date range.
   */
  async getAvailabilityBoard(
    query: AvailabilityBoardQuery,
    actor: SchedulingActorContext
  ): Promise<AvailabilityBoardResult> {
    if (actor.role === 'TEACHER') {
      throw new ApiError(
        'Teachers cannot access the scheduling availability board',
        403,
        'FORBIDDEN'
      );
    }

    if (actor.role === 'PARENT' && query.studentProfileId) {
      const owned = await this.studentProfileMapper.isOwnedByAccount(
        query.studentProfileId,
        actor.accountId
      );
      if (!owned) {
        throw new ApiError('Student profile does not belong to current parent', 403, 'FORBIDDEN');
      }
    }

    const nowMs = this.now();
    const todayUtc8 = TimeSlotClock.getTodayDateUtc8(new Date(nowMs));
    const dateFrom = query.dateFrom ?? todayUtc8;
    const dateTo = query.dateTo ?? TimeSlotClock.addDaysIsoDate(dateFrom, 6);
    if (dateTo < dateFrom) {
      throw new ApiError('dateTo must be on or after dateFrom', 400, 'INVALID_DATE_RANGE');
    }

    const dates: string[] = [];
    for (let i = 0; i < MAX_BOARD_DAYS; i += 1) {
      const dateStr = TimeSlotClock.addDaysIsoDate(dateFrom, i);
      if (dateStr > dateTo) {
        break;
      }
      dates.push(dateStr);
    }

    const allTeachers = await this.teacherProfileMapper.findAllWithDetails();
    const [pendingSchedules, activeTiers] = await Promise.all([
      this.teacherPriceScheduleMapper.findAllPending().then((res) => res ?? []),
      typeof this.priceTierMapper?.listActive === 'function'
        ? this.priceTierMapper.listActive().catch(() => [])
        : Promise.resolve([]),
    ]);
    const tierPointsById = new Map<string, number>();
    for (const tier of activeTiers) {
      tierPointsById.set(tier.id, Number(tier.points));
    }

    const pendingScheduleByTeacher = new Map<
      string,
      { effectiveDate: string; toPricePoints: number | null }
    >();
    for (const schedule of pendingSchedules) {
      if (!pendingScheduleByTeacher.has(schedule.teacherProfileId)) {
        pendingScheduleByTeacher.set(schedule.teacherProfileId, {
          effectiveDate: schedule.effectiveDate,
          toPricePoints: tierPointsById.get(schedule.toPriceTierId) ?? null,
        });
      }
    }

    const filteredTeachers = allTeachers.filter((teacher) => {
      if (teacher.status !== 'ACTIVE') {
        return false;
      }
      if (query.priceTier !== undefined) {
        const pending = pendingScheduleByTeacher.get(teacher.id);
        const matchesCurrent = teacher.priceTierPoints === query.priceTier;
        const matchesPending = pending?.toPricePoints === query.priceTier;
        if (!matchesCurrent && !matchesPending) {
          return false;
        }
      }
      return true;
    });

    const teacherIds = filteredTeachers.map((teacher) => teacher.id);
    const [weeklyBookedMap, taughtBeforeIds] = await Promise.all([
      this.timeslotMapper.countWeeklyBookedByTeachers(teacherIds, dateFrom, dateTo),
      query.studentProfileId
        ? this.timeslotMapper.findTaughtBeforeTeacherIds(query.studentProfileId, null)
        : Promise.resolve(new Set<string>()),
    ]);

    const summaries: AvailabilityTeacherSummary[] = await Promise.all(
      filteredTeachers.map(async (teacher) => {
        const [templateRecord, overrides, occupancies, lessons] = await Promise.all([
          this.teacherWeeklyTemplateMapper.findByTeacherId(teacher.id),
          this.slotOverrideMapper.findByTeacherInRange(teacher.id, dateFrom, dateTo),
          this.occupancyMapper.findByTeacherInRange(teacher.id, dateFrom, dateTo),
          this.timeslotMapper.findTeacherLessonsInRange(teacher.id, dateFrom, dateTo),
        ]);

        const occupiedSet = new Set<string>();
        for (const occ of occupancies) {
          occupiedSet.add(`${occ.lessonDate}|${occ.slotStartAt}`);
        }
        for (const lesson of lessons) {
          if (lesson.lessonDate && lesson.slotStartAt) {
            occupiedSet.add(`${lesson.lessonDate}|${lesson.slotStartAt}`);
            if (lesson.slotKind === 'GROUP') {
              const nextIdx = TimeSlotClock.hmToSlotIndex(lesson.slotStartAt) + 1;
              if (nextIdx < 48) {
                occupiedSet.add(`${lesson.lessonDate}|${TimeSlotClock.slotIndexToHm(nextIdx)}`);
              }
            }
          }
        }

        const overrideMap = new Map<string, string>();
        for (const ov of overrides) {
          overrideMap.set(`${ov.lessonDate}|${ov.slotStartAt}`, ov.overrideType);
        }

        const resignationDate = teacher.resignationDate ?? null;
        const pendingSchedule = pendingScheduleByTeacher.get(teacher.id) ?? null;
        const weeklyBookedCount = weeklyBookedMap.get(teacher.id) ?? 0;
        const availableByDate: Record<string, string[]> = {};
        let openSlotCount = 0;
        let weeklyCapacityCount = 0;

        for (const dateStr of dates) {
          const isResignedDate = Boolean(resignationDate && dateStr >= resignationDate);
          const effectivePrice =
            pendingSchedule && dateStr >= pendingSchedule.effectiveDate
              ? (pendingSchedule.toPricePoints ?? teacher.priceTierPoints)
              : teacher.priceTierPoints;
          const isPriceTierMismatch =
            query.priceTier !== undefined && effectivePrice !== query.priceTier;
          if (isResignedDate || isPriceTierMismatch) {
            availableByDate[dateStr] = [];
            continue;
          }

          const weekdayKey = String(TimeSlotClock.getWeekdayIso(dateStr)) as WeeklyDayKey;
          const templateSlots = new Set<string>(templateRecord?.slotsByDay?.[weekdayKey] ?? []);
          const isPastDate = dateStr < todayUtc8;
          const isEmptyToday = actor.role === 'PARENT' && dateStr === todayUtc8;
          const daySlots: string[] = [];

          for (let slotIndex = GRID_MIN_SLOT_INDEX; slotIndex <= GRID_MAX_SLOT_INDEX; slotIndex += 1) {
            const hm = TimeSlotClock.slotIndexToHm(slotIndex);
            const key = `${dateStr}|${hm}`;
            const overrideType = overrideMap.get(key);
            const isUnavailableOverride =
              overrideType === 'LOCKED_UNAVAILABLE' || overrideType === 'LEAVE_UNAVAILABLE';
            const isOpenByRule =
              (overrideType === 'TEMP_OPEN' || templateSlots.has(hm)) && !isUnavailableOverride;

            if (!isOpenByRule) {
              continue;
            }

            weeklyCapacityCount += 1;

            if (isPastDate || isEmptyToday || occupiedSet.has(key)) {
              continue;
            }

            if (dateStr === todayUtc8 && TimeSlotClock.isSlotExpired(dateStr, hm, nowMs)) {
              continue;
            }

            daySlots.push(hm);
            openSlotCount += 1;
          }

          availableByDate[dateStr] = daySlots;
        }

        const weeklyCapacity = Math.max(weeklyCapacityCount, weeklyBookedCount);
        const taughtBefore = taughtBeforeIds.has(teacher.id);

        return {
          teacherId: teacher.id,
          displayName: teacher.displayName,
          priceTierPoints: teacher.priceTierPoints ?? null,
          monitorProfileId: teacher.monitorProfileId ?? null,
          resignationDate,
          openSlotCount,
          weeklyBookedCount,
          weeklyCapacity,
          taughtBefore,
          matchScore: openSlotCount > 0 ? Math.min(100, 40 + openSlotCount * 5) : 0,
          availableByDate,
        };
      })
    );

    summaries.sort((a, b) => {
      if (a.taughtBefore !== b.taughtBefore) {
        return a.taughtBefore ? -1 : 1;
      }
      if (a.openSlotCount !== b.openSlotCount) {
        return b.openSlotCount - a.openSlotCount;
      }
      return a.weeklyBookedCount - b.weeklyBookedCount;
    });

    return {
      dateFrom,
      dateTo,
      mode: query.mode ?? 'TEMP',
      teachers: summaries,
    };
  }

  /**
   * Returns role-scoped student and group-class scheduling contexts without exposing any PII.
   */
  async getAvailabilityContexts(
    query: { q?: string },
    actor: SchedulingActorContext
  ): Promise<AvailabilityContextsResult> {
    if (actor.role === 'TEACHER') {
      throw new ApiError(
        'Teachers cannot access scheduling availability contexts',
        403,
        'FORBIDDEN'
      );
    }

    const trimmedQuery = query.q?.trim() ?? '';
    const isSearchMode = trimmedQuery.length >= 3;

    let rawStudents: AvailabilityStudentCandidateRecord[] = [];
    if (actor.role === 'ADMIN') {
      rawStudents = isSearchMode
        ? await this.studentProfileMapper.searchAvailabilityCandidatesByNickname(
            trimmedQuery,
            null,
            10
          )
        : await this.studentProfileMapper.listAllActiveOrUnboundForAvailability();
    } else if (actor.role === 'MONITOR') {
      if (!actor.monitorProfileId) {
        rawStudents = [];
      } else if (isSearchMode) {
        rawStudents = await this.studentProfileMapper.searchAvailabilityCandidatesByNickname(
          trimmedQuery,
          actor.monitorProfileId,
          10
        );
      } else {
        rawStudents = await this.studentProfileMapper.listDynamicForMonitorAvailability(
          actor.monitorProfileId,
          actor.accountId
        );
      }
    } else {
      const parentStudents = await this.studentProfileMapper.listByParentAccount(
        actor.accountId,
        false
      );
      rawStudents = parentStudents
        .filter((student) => student.status === 'ACTIVE')
        .map((student) => ({
          id: student.id,
          nickname: student.nickname,
          status: 'ACTIVE' as const,
          trialOwnerMonitorId: null,
          preferredScheduleSlots: student.preferredScheduleSlots ?? [],
        }));
    }

    const studentIds = rawStudents.map((student) => student.id);
    const tierSummaryMap =
      await this.timeslotMapper.listUnscheduledTierSummariesByStudents(studentIds);

    const students: AvailabilityContextStudentDto[] = rawStudents.map((student) => {
      const rawTiers = tierSummaryMap.get(student.id) ?? {};
      const tiersByPrice: Record<string, number> = {};
      let totalUnscheduledCount = 0;

      for (const [tierKey, count] of Object.entries(rawTiers)) {
        const numericCount = Number(count);
        tiersByPrice[String(tierKey)] = numericCount;
        totalUnscheduledCount += numericCount;
      }

      return {
        id: student.id,
        nickname: student.nickname,
        status: student.status,
        tiersByPrice,
        totalUnscheduledCount,
        preferredScheduleSlots: student.preferredScheduleSlots,
      };
    });

    if (actor.role === 'MONITOR' && !isSearchMode) {
      students.sort((a, b) => {
        const aHasUnscheduled = a.totalUnscheduledCount > 0 ? 1 : 0;
        const bHasUnscheduled = b.totalUnscheduledCount > 0 ? 1 : 0;
        if (aHasUnscheduled !== bHasUnscheduled) {
          return bHasUnscheduled - aHasUnscheduled;
        }
        return compareByNicknameAsc(a, b);
      });
    } else if (actor.role === 'ADMIN' || isSearchMode) {
      students.sort(compareByNicknameAsc);
    }

    let rawClasses: GroupClassRecord[] = [];
    if (actor.role === 'ADMIN') {
      rawClasses = await this.classMapper.listByFilter({ status: 'ACTIVE' });
    } else if (actor.role === 'MONITOR' && actor.monitorProfileId) {
      rawClasses = await this.classMapper.listByFilter({
        monitorProfileId: actor.monitorProfileId,
        status: 'ACTIVE',
      });
    }

    let classes: AvailabilityContextClassDto[] = [];
    if (rawClasses.length > 0) {
      const classIds = rawClasses.map((cls) => cls.id);
      const needsTeacherLookup = rawClasses.some((cls) => Boolean(cls.teacherProfileId));
      const [classCountMap, teachersWithDetails] = await Promise.all([
        this.timeslotMapper.countUnscheduledByClasses(classIds),
        needsTeacherLookup ? this.teacherProfileMapper.findAllWithDetails() : Promise.resolve([]),
      ]);

      const teacherNameMap = new Map<string, string>();
      for (const teacher of teachersWithDetails) {
        teacherNameMap.set(teacher.id, teacher.displayName);
      }

      classes = rawClasses.map((cls) => ({
        id: cls.id,
        name: cls.name,
        shortName: cls.shortName,
        monitorProfileId: cls.monitorProfileId,
        teacherProfileId: cls.teacherProfileId,
        teacherDisplayName: cls.teacherProfileId
          ? (teacherNameMap.get(cls.teacherProfileId) ?? null)
          : null,
        feePointsPerLesson: cls.feePointsPerLesson,
        unscheduledCount: classCountMap.get(cls.id) ?? 0,
      }));
    }

    const activeTiers = await this.priceTierMapper.listActive().catch(() => []);
    const tierPointsSet = new Set<number>(
      activeTiers
        .map((tier) => Number(tier.points))
        .filter((pts) => Number.isFinite(pts) && pts > 0)
    );
    if (tierPointsSet.size === 0) {
      const fallbackTeachers = await this.teacherProfileMapper.findAllWithDetails().catch(() => []);
      for (const teacher of fallbackTeachers) {
        if (
          teacher.status === 'ACTIVE' &&
          teacher.priceTierPoints !== null &&
          teacher.priceTierPoints !== undefined
        ) {
          tierPointsSet.add(Number(teacher.priceTierPoints));
        }
      }
    }
    const activePriceTiers = [...tierPointsSet].sort((a, b) => a - b);

    return {
      students,
      classes,
      activePriceTiers,
    };
  }
}
