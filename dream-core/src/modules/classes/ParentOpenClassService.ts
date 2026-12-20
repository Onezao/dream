/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { CoursewareLevelMapper } from '../../db/CoursewareLevelMapper.js';
import { CoursewareMapper } from '../../db/CoursewareMapper.js';
import { LearningProgressMapper } from '../../db/LearningProgressMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import {
  type FutureScheduledGroupSlotRowRecord,
  TimeslotMapper,
} from '../../db/TimeslotMapper.js';
import type { GroupClassRecord } from '../../types/classCourseware.types.js';
import type {
  ParentOpenClassChildDto,
  ParentOpenClassContactDto,
  ParentOpenClassCoursewareSummary,
  ParentOpenClassItemDto,
  ParentOpenClassScheduleSummary,
  ParentOpenClassesResponseDto,
} from './classes.types.js';

export interface ParentOpenClassServiceDeps {
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  timeslotMapper?: TimeslotMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  learningProgressMapper?: LearningProgressMapper;
  coursewareMapper?: CoursewareMapper;
  coursewareLevelMapper?: CoursewareLevelMapper;
}

const MAX_SCHEDULE_SUMMARIES = 4;

/**
 * Converts a YYYY-MM-DD calendar date (stored in UTC+8) to ISO weekday 1..7 (Monday=1 .. Sunday=7).
 */
function toUtcPlus8Weekday(lessonDate: string): number | null {
  const parts = lessonDate.split('-').map((part) => Number(part));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return null;
  }
  const [year, month, day] = parts;
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
}

function normalizeTimeHm(raw: string): string {
  return raw.trim().slice(0, 5);
}

/**
 * Merges consecutive 30-min slots on the same classId + lessonDate into single windows,
 * deduplicates by (weekday, startTime, endTime), sorts by weekday ASC, startTime ASC,
 * and limits to at most MAX_SCHEDULE_SUMMARIES entries per class.
 */
function buildScheduleSummariesByClass(
  slots: FutureScheduledGroupSlotRowRecord[]
): Map<string, ParentOpenClassScheduleSummary[]> {
  const byClassAndDate = new Map<string, Map<string, { startTime: string; endTime: string }[]>>();

  for (const slot of slots) {
    if (!slot.lessonDate || !slot.slotStartAt || !slot.slotEndAt) {
      continue;
    }
    const startTime = normalizeTimeHm(slot.slotStartAt);
    const endTime = normalizeTimeHm(slot.slotEndAt);
    if (!startTime || !endTime) {
      continue;
    }

    let dateMap = byClassAndDate.get(slot.classId);
    if (!dateMap) {
      dateMap = new Map();
      byClassAndDate.set(slot.classId, dateMap);
    }
    let daySlots = dateMap.get(slot.lessonDate);
    if (!daySlots) {
      daySlots = [];
      dateMap.set(slot.lessonDate, daySlots);
    }
    daySlots.push({ startTime, endTime });
  }

  const result = new Map<string, ParentOpenClassScheduleSummary[]>();

  for (const [classId, dateMap] of byClassAndDate.entries()) {
    const deduped = new Map<string, ParentOpenClassScheduleSummary>();

    for (const [lessonDate, daySlots] of dateMap.entries()) {
      const weekday = toUtcPlus8Weekday(lessonDate);
      if (weekday === null) {
        continue;
      }
      daySlots.sort((a, b) =>
        a.startTime.localeCompare(b.startTime) || a.endTime.localeCompare(b.endTime)
      );

      const merged: { startTime: string; endTime: string }[] = [];
      for (const current of daySlots) {
        const previous = merged[merged.length - 1];
        if (previous && previous.endTime === current.startTime) {
          previous.endTime = current.endTime;
        } else if (previous && previous.startTime === current.startTime && previous.endTime === current.endTime) {
          continue;
        } else {
          merged.push({ startTime: current.startTime, endTime: current.endTime });
        }
      }

      for (const window of merged) {
        const key = `${weekday}|${window.startTime}|${window.endTime}`;
        if (!deduped.has(key)) {
          deduped.set(key, {
            weekday,
            startTime: window.startTime,
            endTime: window.endTime,
          });
        }
      }
    }

    const sorted = Array.from(deduped.values())
      .sort(
        (a, b) =>
          a.weekday - b.weekday ||
          a.startTime.localeCompare(b.startTime) ||
          a.endTime.localeCompare(b.endTime)
      )
      .slice(0, MAX_SCHEDULE_SUMMARIES);

    result.set(classId, sorted);
  }

  return result;
}

function getSortTier(item: ParentOpenClassItemDto): number {
  if (item.teacherDisplayName !== null && item.scheduleSummaries.length > 0) {
    return 0;
  }
  if (item.teacherDisplayName !== null) {
    return 1;
  }
  return 2;
}

function extractValidMonitorQrKey(
  monitor: { status: string; wechatQrKey: string | null } | undefined | null
): string | null {
  if (!monitor || monitor.status === 'RESIGNED' || !monitor.wechatQrKey) {
    return null;
  }
  const trimmed = monitor.wechatQrKey.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Read-only domain service for parent discovery of open (non-full) ACTIVE group classes
 * and real-time contact verification before showing a monitor's WeChat QR code.
 */
export class ParentOpenClassService {
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly coursewareMapper: CoursewareMapper;
  private readonly coursewareLevelMapper: CoursewareLevelMapper;

  constructor(deps: ParentOpenClassServiceDeps = {}) {
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper();
    this.classMapper = deps.classMapper ?? new ClassMapper();
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper();
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper();
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper();
    this.learningProgressMapper = deps.learningProgressMapper ?? new LearningProgressMapper();
    this.coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper();
    this.coursewareLevelMapper = deps.coursewareLevelMapper ?? new CoursewareLevelMapper();
  }

  private async requireActiveChildren(actorAccountId: string): Promise<ParentOpenClassChildDto[]> {
    const activeChildren = await this.studentProfileMapper.findActiveByAccountId(actorAccountId);
    if (activeChildren.length === 0) {
      throw new ApiError(
        'At least one active formal student profile is required',
        403,
        'FORMAL_STUDENT_REQUIRED'
      );
    }
    return activeChildren.map((child) => ({
      id: child.id,
      nickname: child.nickname,
    }));
  }

  /**
   * Lists all ACTIVE non-full group classes visible to a parent with >= 1 ACTIVE child.
   * Strictly projects whitelisted fields (no feePointsPerLesson, monitorWechatQrKey, progressNote,
   * or other families' student identifiers).
   */
  async listOpenClassesForParent(actorAccountId: string): Promise<ParentOpenClassesResponseDto> {
    const children = await this.requireActiveChildren(actorAccountId);

    const activeClasses = await this.classMapper.listByFilter({ status: 'ACTIVE' });
    if (activeClasses.length === 0) {
      return { children, items: [] };
    }

    const allClassIds = activeClasses.map((groupClass) => groupClass.id);
    const activeCounts = await this.classStudentMapper.countActiveByClassIds(allClassIds);

    const openClasses: { record: GroupClassRecord; remainingSeats: number }[] = [];
    for (const groupClass of activeClasses) {
      const boundCount = activeCounts.get(groupClass.id) ?? 0;
      const remainingSeats = groupClass.maxStudents - boundCount;
      if (remainingSeats >= 1) {
        openClasses.push({ record: groupClass, remainingSeats });
      }
    }

    if (openClasses.length === 0) {
      return { children, items: [] };
    }

    const openClassIds = openClasses.map((entry) => entry.record.id);
    const childIds = children.map((child) => child.id);
    const teacherIds = Array.from(
      new Set(
        openClasses
          .map((entry) => entry.record.teacherProfileId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const monitorIds = Array.from(
      new Set(openClasses.map((entry) => entry.record.monitorProfileId).filter(Boolean))
    );

    const [ownMemberships, teachers, monitors, futureSlots, progressRecords] = await Promise.all([
      this.classStudentMapper.listActiveStudentIdsByClassesAndStudents(openClassIds, childIds),
      this.teacherProfileMapper.findByIds(teacherIds),
      this.monitorProfileMapper.findByIds(monitorIds),
      this.timeslotMapper.listFutureScheduledGroupSlotsByClassIds(openClassIds),
      this.learningProgressMapper.listActiveByTargets('CLASS', openClassIds),
    ]);

    const coursewareIds = Array.from(
      new Set(progressRecords.map((progress) => progress.coursewareId).filter(Boolean))
    );
    const levelIds = Array.from(
      new Set(
        progressRecords
          .map((progress) => progress.currentLevelId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const [coursewares, levels] = await Promise.all([
      this.coursewareMapper.findByIds(coursewareIds),
      this.coursewareLevelMapper.findByIds(levelIds),
    ]);

    const enrolledByClass = new Map<string, string[]>();
    for (const membership of ownMemberships) {
      let list = enrolledByClass.get(membership.classId);
      if (!list) {
        list = [];
        enrolledByClass.set(membership.classId, list);
      }
      list.push(membership.studentProfileId);
    }

    const scheduleByClass = buildScheduleSummariesByClass(futureSlots);

    const coursewaresByClass = new Map<string, ParentOpenClassCoursewareSummary[]>();
    for (const progress of progressRecords) {
      const courseware = coursewares.get(progress.coursewareId);
      if (!courseware) {
        continue;
      }
      const coursewareName = (courseware.nameZh || courseware.nameEn || '').trim();
      if (!coursewareName) {
        continue;
      }
      const level = progress.currentLevelId ? levels.get(progress.currentLevelId) : undefined;
      const summary: ParentOpenClassCoursewareSummary = {
        coursewareName,
        levelName: level?.nameEn ? level.nameEn.trim() : null,
      };

      let list = coursewaresByClass.get(progress.targetId);
      if (!list) {
        list = [];
        coursewaresByClass.set(progress.targetId, list);
      }
      list.push(summary);
    }

    const sortableItems: { item: ParentOpenClassItemDto; createdAtMs: number }[] = openClasses.map(
      ({ record, remainingSeats }) => {
        const teacher = record.teacherProfileId ? teachers.get(record.teacherProfileId) : undefined;
        const teacherDisplayName =
          teacher && teacher.status !== 'RESIGNED' ? teacher.displayName : null;

        const monitor = monitors.get(record.monitorProfileId);
        const qrKey = extractValidMonitorQrKey(monitor);

        const item: ParentOpenClassItemDto = {
          id: record.id,
          name: record.name,
          shortName: record.shortName,
          maxStudents: record.maxStudents,
          remainingSeats,
          teacherDisplayName,
          scheduleSummaries: scheduleByClass.get(record.id) ?? [],
          coursewares: coursewaresByClass.get(record.id) ?? [],
          monitorDisplayName: monitor?.displayName ?? '',
          hasMonitorWechatQr: Boolean(qrKey),
          enrolledChildIds: enrolledByClass.get(record.id) ?? [],
        };

        return {
          item,
          createdAtMs:
            record.createdAt instanceof Date
              ? record.createdAt.getTime()
              : new Date(record.createdAt).getTime(),
        };
      }
    );

    sortableItems.sort((a, b) => {
      const tierDiff = getSortTier(a.item) - getSortTier(b.item);
      if (tierDiff !== 0) {
        return tierDiff;
      }
      const seatsDiff = a.item.remainingSeats - b.item.remainingSeats;
      if (seatsDiff !== 0) {
        return seatsDiff;
      }
      const nameDiff = a.item.name.localeCompare(b.item.name, 'zh-CN');
      if (nameDiff !== 0) {
        return nameDiff;
      }
      return b.createdAtMs - a.createdAtMs;
    });

    return {
      children,
      items: sortableItems.map((entry) => entry.item),
    };
  }

  /**
   * Re-validates that a group class is still ACTIVE and non-full in real time, then returns
   * its owning monitor's contact info (including private WeChat QR storage key when available).
   */
  async getOpenClassContactForParent(
    actorAccountId: string,
    classId: string
  ): Promise<ParentOpenClassContactDto> {
    await this.requireActiveChildren(actorAccountId);

    const groupClass = await this.classMapper.findById(classId);
    if (!groupClass || groupClass.status !== 'ACTIVE') {
      throw new ApiError(
        'This group class is no longer open for enrollment',
        409,
        'CLASS_NO_LONGER_OPEN'
      );
    }

    const activeBoundCount = await this.classStudentMapper.countActiveByClassId(classId);
    if (activeBoundCount >= groupClass.maxStudents) {
      throw new ApiError(
        'This group class is no longer open for enrollment',
        409,
        'CLASS_NO_LONGER_OPEN'
      );
    }

    const monitor = await this.monitorProfileMapper.findById(groupClass.monitorProfileId);
    const qrKey = extractValidMonitorQrKey(monitor);

    return {
      classId: groupClass.id,
      className: groupClass.name,
      shortName: groupClass.shortName,
      monitorProfileId: groupClass.monitorProfileId,
      monitorDisplayName: monitor?.displayName ?? '',
      hasMonitorWechatQr: Boolean(qrKey),
      monitorWechatQrKey: qrKey,
    };
  }
}
