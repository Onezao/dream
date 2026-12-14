/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { LearningProgressMapper } from '../../db/LearningProgressMapper.js';
import { TeacherSalaryItemMapper } from '../../db/TeacherSalaryItemMapper.js';
import { TeacherSalaryReportMapper } from '../../db/TeacherSalaryReportMapper.js';
import { ProcessNotePrivacyScanner } from '../courseware/ProcessNotePrivacyScanner.js';
import type { PrivacyScanStudentIdentity } from '../courseware/courseware.types.js';
import type { StudentProfileRecord } from '../../types/studentProfile.types.js';
import type { GroupClassRecord } from '../../types/classCourseware.types.js';
import type {
  TeacherSalaryItemRecord,
  TeacherSalaryReportRecord,
} from '../settlement/settlement.types.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import {
  type AttendanceActorContext,
  getNaturalMondayUtc8,
  type TeacherHistoryQueryInput,
  TeacherHistoryQuerySchema,
  type TeacherNotesPort,
  type UpdateTeacherHistoryNotesInput,
  UpdateTeacherHistoryNotesSchema,
} from './attendance.types.js';

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const UTC8_OFFSET_MS = 8 * MS_PER_HOUR;

export type TeachingFulfillmentType = 'NORMAL' | 'SUB_COVER' | 'SUBBED' | 'EXCEPTION';

export type SettlementBadgeState =
  | 'PENDING_REPORT'
  | 'REPORT_DRAFT'
  | 'REPORT_READY'
  | 'PAID'
  | 'NOT_PAYABLE';

export interface TeachingHistorySettlementBadge {
  state: SettlementBadgeState;
  isoWeekCode: string | null;
  salaryReportId: string | null;
}

export interface TeachingHistoryCard {
  groupKey: string;
  lessonDate: string;
  startSlot: string;
  endSlot: string;
  slotCount: number;
  timeslotIds: string[];
  primaryTimeslotId: string;
  slotKind: TimeslotRecord['slotKind'];
  studentProfileId: string | null;
  studentEnglishName: string | null;
  classId: string | null;
  className: string | null;
  fulfillmentType: TeachingFulfillmentType;
  status: string;
  isEditable: boolean;
  completedAt: string | null;
  studentNote: string | null;
  processNote: string | null;
  settlement: TeachingHistorySettlementBadge;
}

export interface TeachingHistoryResult {
  items: TeachingHistoryCard[];
  hasMore: boolean;
  totalGrouped: number;
  summaryStats: {
    normalCount: number;
    subCoverCount: number;
    subbedCount: number;
    exceptionCount: number;
    billableCount: number;
  };
}

export interface TeacherHistoryServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  teacherNotesPort?: TeacherNotesPort;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  learningProgressMapper?: LearningProgressMapper;
  teacherSalaryItemMapper?: TeacherSalaryItemMapper;
  teacherSalaryReportMapper?: TeacherSalaryReportMapper;
  privacyScanner?: ProcessNotePrivacyScanner;
  now?: () => Date;
}

/** Internal pre-enrichment grouping shape used while merging consecutive slots. */
interface GroupedLesson {
  lessonDate: string;
  startSlot: string;
  endSlot: string;
  slotCount: number;
  timeslotIds: string[];
  slotKind: TimeslotRecord['slotKind'];
  studentProfileId: string | null;
  classId: string | null;
  fulfillmentType: TeachingFulfillmentType;
  canEditNotes: boolean;
}

interface EnrichmentContext {
  itemByTimeslotId: Map<string, TeacherSalaryItemRecord>;
  reportById: Map<string, TeacherSalaryReportRecord>;
  studentById: Map<string, StudentProfileRecord>;
  classById: Map<string, GroupClassRecord>;
  processNoteByTarget: Map<string, string | null>;
}

function parseUtc8DateRange(range: string, now: Date): { startAt: Date; endAt: Date } {
  const utc8Now = new Date(now.getTime() + UTC8_OFFSET_MS);
  const year = utc8Now.getUTCFullYear();
  const month = utc8Now.getUTCMonth();

  if (range === 'THIS_WEEK' || range === 'LAST_WEEK') {
    const thisMondayStr = getNaturalMondayUtc8(now);
    const [my, mm, md] = thisMondayStr.split('-').map(Number);
    const thisMondayUtcMs = Date.UTC(my, mm - 1, md, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    if (range === 'THIS_WEEK') {
      return {
        startAt: new Date(thisMondayUtcMs),
        endAt: new Date(thisMondayUtcMs + 7 * MS_PER_DAY),
      };
    }
    return {
      startAt: new Date(thisMondayUtcMs - 7 * MS_PER_DAY),
      endAt: new Date(thisMondayUtcMs),
    };
  }

  if (range === 'THIS_MONTH') {
    const startUtcMs = Date.UTC(year, month, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    const endUtcMs = Date.UTC(year, month + 1, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    return { startAt: new Date(startUtcMs), endAt: new Date(endUtcMs) };
  }

  if (range === 'LAST_MONTH') {
    const startUtcMs = Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    const endUtcMs = Date.UTC(year, month, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
    return { startAt: new Date(startUtcMs), endAt: new Date(endUtcMs) };
  }

  const [y, m] = range.split('-').map(Number);
  const startUtcMs = Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
  const endUtcMs = Date.UTC(y, m, 1, 0, 0, 0, 0) - UTC8_OFFSET_MS;
  return { startAt: new Date(startUtcMs), endAt: new Date(endUtcMs) };
}

function classifyFulfillmentType(
  ts: TimeslotRecord,
  teacherId: string
): TeachingFulfillmentType {
  if (ts.status === 'CANCELLED') {
    return 'EXCEPTION';
  }
  if (ts.currentTeacherId === teacherId && ts.originalTeacherId !== teacherId) {
    return 'SUB_COVER';
  }
  if (ts.originalTeacherId === teacherId && ts.currentTeacherId !== teacherId) {
    return 'SUBBED';
  }
  return 'NORMAL';
}

function toIsoString(value: Date | null | undefined): string | null {
  if (!value) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * M3B service for teacher teaching history (consecutive-lesson grouping + 20-item pagination)
 * and post-lesson notes update with zero settlement side effects.
 */
export class TeacherHistoryService {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly teacherNotesPort?: TeacherNotesPort;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly teacherSalaryItemMapper: TeacherSalaryItemMapper;
  private readonly teacherSalaryReportMapper: TeacherSalaryReportMapper;
  private readonly privacyScanner: ProcessNotePrivacyScanner;
  private readonly now: () => Date;

  constructor(deps: TeacherHistoryServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(this.db);
    this.teacherNotesPort = deps.teacherNotesPort;
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(this.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(this.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(this.db);
    this.learningProgressMapper = deps.learningProgressMapper ?? new LearningProgressMapper(this.db);
    this.teacherSalaryItemMapper =
      deps.teacherSalaryItemMapper ?? new TeacherSalaryItemMapper(this.db);
    this.teacherSalaryReportMapper =
      deps.teacherSalaryReportMapper ?? new TeacherSalaryReportMapper(this.db);
    this.privacyScanner = deps.privacyScanner ?? new ProcessNotePrivacyScanner();
    this.now = deps.now ?? (() => new Date());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Lists past teaching history (`lesson_start_at < now`) grouped by consecutive 30-min slots.
   */
  async listTeachingHistory(
    rawQuery: TeacherHistoryQueryInput,
    actor: AttendanceActorContext
  ): Promise<TeachingHistoryResult> {
    if (actor.role !== 'TEACHER' || !actor.teacherProfileId) {
      throw new ApiError(
        'Only active teachers can view their teaching history',
        403,
        'FORBIDDEN'
      );
    }

    const query = TeacherHistoryQuerySchema.parse(rawQuery);
    const now = this.now();
    const { startAt, endAt } = parseUtc8DateRange(query.range, now);
    const teacherId = actor.teacherProfileId;

    const rawLessons = await this.timeslotMapper.findTeacherHistoryLessons({
      teacherId,
      now,
      startAt,
      endAt,
      studentProfileId: query.studentProfileId,
    });

    const summaryStats = {
      normalCount: 0,
      subCoverCount: 0,
      subbedCount: 0,
      exceptionCount: 0,
      billableCount: 0,
    };

    const filtered: Array<{ ts: TimeslotRecord; fulfillmentType: TeachingFulfillmentType }> = [];
    const tsById = new Map<string, TimeslotRecord>();
    for (const ts of rawLessons) {
      if (!ts.lessonDate || !ts.slotStartAt || !ts.slotEndAt || !ts.lessonStartAt) {
        continue;
      }
      const fType = classifyFulfillmentType(ts, teacherId);
      if (fType === 'NORMAL' && ts.status === 'COMPLETED') summaryStats.normalCount += 1;
      if (fType === 'SUB_COVER' && ts.status === 'COMPLETED') summaryStats.subCoverCount += 1;
      if (fType === 'SUBBED') summaryStats.subbedCount += 1;
      if (fType === 'EXCEPTION') summaryStats.exceptionCount += 1;

      if (query.fulfillmentType && fType !== query.fulfillmentType) {
        continue;
      }
      filtered.push({ ts, fulfillmentType: fType });
      tsById.set(ts.id, ts);
    }
    summaryStats.billableCount = summaryStats.normalCount + summaryStats.subCoverCount;

    // Sort ascending to merge consecutive slots cleanly, then reverse to descending
    const asc = [...filtered].sort((a, b) => {
      const timeDiff = a.ts.lessonStartAt!.getTime() - b.ts.lessonStartAt!.getTime();
      return timeDiff !== 0 ? timeDiff : a.ts.id.localeCompare(b.ts.id);
    });

    const grouped: GroupedLesson[] = [];
    for (const item of asc) {
      const { ts, fulfillmentType } = item;
      const resolvedStudentId = ts.actualStudentProfileId ?? ts.studentProfileId ?? null;
      const targetKey =
        ts.slotKind === 'ONE_ON_ONE'
          ? `1V1:${resolvedStudentId ?? ''}`
          : `GRP:${ts.classId ?? ''}`;
      const canEdit =
        ts.currentTeacherId === teacherId &&
        ts.status === 'COMPLETED' &&
        fulfillmentType !== 'SUBBED';

      const prev = grouped[grouped.length - 1];
      const prevTargetKey = prev
        ? prev.slotKind === 'ONE_ON_ONE'
          ? `1V1:${prev.studentProfileId ?? ''}`
          : `GRP:${prev.classId ?? ''}`
        : null;

      if (
        prev &&
        prev.lessonDate === ts.lessonDate &&
        prevTargetKey === targetKey &&
        prev.fulfillmentType === fulfillmentType &&
        prev.endSlot === ts.slotStartAt
      ) {
        prev.endSlot = ts.slotEndAt!;
        prev.slotCount += 1;
        prev.timeslotIds.push(ts.id);
        prev.canEditNotes = prev.canEditNotes && canEdit;
      } else {
        grouped.push({
          lessonDate: ts.lessonDate!,
          startSlot: ts.slotStartAt!,
          endSlot: ts.slotEndAt!,
          slotCount: 1,
          timeslotIds: [ts.id],
          slotKind: ts.slotKind,
          studentProfileId: resolvedStudentId,
          classId: ts.classId,
          fulfillmentType,
          canEditNotes: canEdit,
        });
      }
    }

    grouped.reverse();

    const paged = grouped.slice(query.offset, query.offset + query.limit);
    const items = await this.enrichCards(paged, tsById);

    return {
      items,
      hasMore: query.offset + query.limit < grouped.length,
      totalGrouped: grouped.length,
      summaryStats,
    };
  }

  private async enrichCards(
    cards: GroupedLesson[],
    tsById: Map<string, TimeslotRecord>
  ): Promise<TeachingHistoryCard[]> {
    if (cards.length === 0) {
      return [];
    }

    // 1. Batch-load settlement items for every timeslot on the current page.
    const allTimeslotIds = Array.from(new Set(cards.flatMap((c) => c.timeslotIds)));
    const salaryItems = await this.teacherSalaryItemMapper.listByTimeslotIds(allTimeslotIds);
    const itemByTimeslotId = new Map<string, TeacherSalaryItemRecord>();
    for (const item of salaryItems) {
      if (!itemByTimeslotId.has(item.timeslotId)) {
        itemByTimeslotId.set(item.timeslotId, item);
      }
    }

    // 2. Batch-load weekly reports referenced by those items.
    const reportIds = Array.from(new Set(salaryItems.map((i) => i.salaryReportId)));
    const reports = await this.teacherSalaryReportMapper.findByIds(reportIds);
    const reportById = new Map<string, TeacherSalaryReportRecord>();
    for (const report of reports) {
      reportById.set(report.id, report);
    }

    // 3. Deduplicate unique note targets and batch-load student/class + learning progress.
    const studentTargets = new Set<string>();
    const classTargets = new Set<string>();
    for (const card of cards) {
      if (card.slotKind === 'ONE_ON_ONE' && card.studentProfileId) {
        studentTargets.add(card.studentProfileId);
      } else if (card.classId) {
        classTargets.add(card.classId);
      }
    }

    const studentById = new Map<string, StudentProfileRecord>();
    for (const id of studentTargets) {
      const record = await this.studentProfileMapper.findById(id);
      if (record) {
        studentById.set(id, record);
      }
    }
    const classById = new Map<string, GroupClassRecord>();
    for (const id of classTargets) {
      const record = await this.classMapper.findById(id);
      if (record) {
        classById.set(id, record);
      }
    }
    const processNoteByTarget = new Map<string, string | null>();
    for (const id of studentTargets) {
      const bindings = await this.learningProgressMapper.listActiveByTarget('STUDENT', id);
      processNoteByTarget.set(`STUDENT:${id}`, bindings[0]?.processNote ?? null);
    }
    for (const id of classTargets) {
      const bindings = await this.learningProgressMapper.listActiveByTarget('CLASS', id);
      processNoteByTarget.set(`CLASS:${id}`, bindings[0]?.processNote ?? null);
    }

    const context: EnrichmentContext = {
      itemByTimeslotId,
      reportById,
      studentById,
      classById,
      processNoteByTarget,
    };

    return cards.map((card) => this.buildCard(card, tsById, context));
  }

  private buildCard(
    card: GroupedLesson,
    tsById: Map<string, TimeslotRecord>,
    context: EnrichmentContext
  ): TeachingHistoryCard {
    const primaryTimeslotId = card.timeslotIds[0];
    const primaryTs = tsById.get(primaryTimeslotId);
    const status = primaryTs?.status ?? 'COMPLETED';

    let completedAt: string | null = null;
    for (const id of card.timeslotIds) {
      const ts = tsById.get(id);
      if (ts?.completedAt) {
        const iso = toIsoString(ts.completedAt);
        if (iso && (completedAt === null || iso > completedAt)) {
          completedAt = iso;
        }
      }
    }

    const targetKey =
      card.slotKind === 'ONE_ON_ONE'
        ? `1V1:${card.studentProfileId ?? ''}`
        : `GRP:${card.classId ?? ''}`;
    const groupKey = `${card.lessonDate}:${targetKey}:${card.fulfillmentType}:${primaryTimeslotId}`;

    const settlement = this.resolveSettlement(
      card.fulfillmentType,
      status,
      primaryTimeslotId,
      context
    );

    let studentNote: string | null = null;
    let studentEnglishName: string | null = null;
    let className: string | null = null;
    let archived = false;
    let locked = false;
    let processNote: string | null = null;

    if (card.slotKind === 'ONE_ON_ONE' && card.studentProfileId) {
      const student = context.studentById.get(card.studentProfileId);
      studentNote = student ? student.studentNote : null;
      studentEnglishName = student ? student.englishName : null;
      archived = !student || student.status === 'ARCHIVED' || student.deletedAt != null;
      processNote = context.processNoteByTarget.get(`STUDENT:${card.studentProfileId}`) ?? null;
    } else if (card.classId) {
      const cls = context.classById.get(card.classId);
      className = cls ? cls.name : null;
      locked = !cls || cls.status !== 'ACTIVE';
      studentNote = null;
      processNote = context.processNoteByTarget.get(`CLASS:${card.classId}`) ?? null;
    }

    const isEditable = card.canEditNotes && !archived && !locked;

    return {
      groupKey,
      lessonDate: card.lessonDate,
      startSlot: card.startSlot,
      endSlot: card.endSlot,
      slotCount: card.slotCount,
      timeslotIds: card.timeslotIds,
      primaryTimeslotId,
      slotKind: card.slotKind,
      studentProfileId: card.studentProfileId,
      studentEnglishName,
      classId: card.classId,
      className,
      fulfillmentType: card.fulfillmentType,
      status,
      isEditable,
      completedAt,
      studentNote,
      processNote,
      settlement,
    };
  }

  private resolveSettlement(
    fulfillmentType: TeachingFulfillmentType,
    status: string,
    primaryTimeslotId: string,
    context: EnrichmentContext
  ): TeachingHistorySettlementBadge {
    if (fulfillmentType === 'SUBBED' || fulfillmentType === 'EXCEPTION' || status === 'CANCELLED') {
      return { state: 'NOT_PAYABLE', isoWeekCode: null, salaryReportId: null };
    }

    const item = context.itemByTimeslotId.get(primaryTimeslotId);
    if (!item) {
      return { state: 'PENDING_REPORT', isoWeekCode: null, salaryReportId: null };
    }

    const report = context.reportById.get(item.salaryReportId);
    let state: SettlementBadgeState;
    switch (report?.status) {
      case 'READY_TO_PAY':
        state = 'REPORT_READY';
        break;
      case 'PAID':
        state = 'PAID';
        break;
      case 'DRAFT_REVIEW':
        state = 'REPORT_DRAFT';
        break;
      default:
        state = 'REPORT_DRAFT';
    }

    return {
      state,
      isoWeekCode: report?.isoWeekCode ?? null,
      salaryReportId: report?.id ?? item.salaryReportId,
    };
  }

  /**
   * Updates post-lesson notes for a COMPLETED timeslot taught by the actor.
   * Zero modifications to `dream.timeslots` settlement or status fields.
   */
  async updatePostLessonNotes(
    timeslotId: string,
    rawInput: UpdateTeacherHistoryNotesInput,
    actor: AttendanceActorContext
  ): Promise<{ timeslotId: string; updated: true }> {
    if (actor.role !== 'TEACHER' || !actor.teacherProfileId) {
      throw new ApiError('Only teachers can update post-lesson notes', 403, 'FORBIDDEN');
    }

    const input = UpdateTeacherHistoryNotesSchema.parse(rawInput);

    return this.runTx(async (client) => {
      const ts = await this.timeslotMapper.findByIdForUpdate(timeslotId, client);
      if (!ts) {
        throw new ApiError('Timeslot not found', 404, 'TIMESLOT_NOT_FOUND');
      }
      if (ts.currentTeacherId !== actor.teacherProfileId) {
        throw new ApiError(
          'Only the actual teaching teacher can update post-lesson notes',
          403,
          'FORBIDDEN'
        );
      }
      if (ts.status !== 'COMPLETED') {
        throw new ApiError(
          'Post-lesson notes can only be updated for COMPLETED lessons',
          409,
          'INVALID_TIMESLOT_STATE'
        );
      }

      await this.assertTargetStillEditable(ts, client);

      if (
        ts.slotKind === 'GROUP' &&
        ts.classId &&
        input.processNote &&
        input.processNote.trim().length > 0
      ) {
        const members = await this.classStudentMapper.listByClassId(
          ts.classId,
          ['ACTIVE', 'REMOVED', 'CLASS_ARCHIVED_READONLY'],
          client
        );
        if (members.length > 0) {
          const profiles = await Promise.all(
            members.map((member) =>
              this.studentProfileMapper.findById(member.studentProfileId, client)
            )
          );
          const identities: PrivacyScanStudentIdentity[] = [];
          for (const profile of profiles) {
            if (profile) {
              identities.push({
                realName: profile.realName,
                englishName: profile.englishName,
                nickname: profile.nickname,
              });
            }
          }
          this.privacyScanner.scan(
            input.processNote,
            identities,
            input.confirmMatchedWords
          );
        }
      }

      if (this.teacherNotesPort) {
        await this.teacherNotesPort.updatePostLessonNotes(
          {
            timeslot: ts,
            studentNote: input.studentNote,
            processNote: input.processNote,
            coursewareLevelId: input.coursewareLevelId,
            progressId: input.progressId,
            confirmMatchedWords: input.confirmMatchedWords,
            actor,
          },
          client
        );
      }

      return { timeslotId: ts.id, updated: true };
    });
  }

  /**
   * Read-only enforcement: archived/deleted students and dissolved/archived classes
   * must not receive post-lesson note writes, even though their history remains viewable.
   */
  private async assertTargetStillEditable(ts: TimeslotRecord, client: PoolClient): Promise<void> {
    if (ts.slotKind === 'ONE_ON_ONE') {
      const studentId = ts.actualStudentProfileId ?? ts.studentProfileId;
      if (studentId) {
        const student = await this.studentProfileMapper.findById(studentId, client);
        if (!student || student.status === 'ARCHIVED' || student.deletedAt != null) {
          throw new ApiError('Target student or class is archived', 409, 'INVALID_TIMESLOT_STATE');
        }
      }
      return;
    }

    if (ts.classId) {
      const cls = await this.classMapper.findById(ts.classId, client);
      if (!cls || cls.status !== 'ACTIVE') {
        throw new ApiError('Target student or class is archived', 409, 'INVALID_TIMESLOT_STATE');
      }
    }
  }
}
