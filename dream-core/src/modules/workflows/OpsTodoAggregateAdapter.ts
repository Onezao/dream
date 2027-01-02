/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { AttendanceAnomalyMapper, type AnomalyType, type AttendanceAnomalyRecord } from '../../db/AttendanceAnomalyMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { HomeBadgeReadMapper } from '../../db/HomeBadgeReadMapper.js';
import { MonitorProfileMapper, type MonitorProfileMinimal } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { SubstitutionTicketMapper, type SubstitutionTicketRecord } from '../../db/SubstitutionTicketMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { TeacherSalaryReportMapper } from '../../db/TeacherSalaryReportMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { TransferOrderMapper } from '../../db/TransferOrderMapper.js';
import type { GroupClassRecord } from '../../types/classCourseware.types.js';
import type { TeacherProfileWithDetailsRecord } from '../../types/teacherProfile.types.js';
import type { CourseOrderRecord, TimeslotRecord } from '../orders/orders.types.js';
import type {
  TeacherSalaryReportRecord,
  TransferOrderRecord,
} from '../settlement/settlement.types.js';
import type {
  OpsBadgeProbePorts,
  OpsBadgeScopeInput,
  OpsBadgesDto,
} from '../m0/homeBadge.types.js';
import type { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import type {
  AdminOpsTodosQueryInput,
  MonitorOpsTodosQueryInput,
  OpsTodoAggregatePort,
  OpsTodoAggregateRawData,
  OpsTodoKeysetCursor,
  OpsTodoRawItem,
  OpsTodoSlotItemDto,
} from '../workspace/workspace.types.js';

const MS_PER_HOUR = 3_600_000;
const CROSS_GROUP_RESCUE_WINDOW_MS = 3 * MS_PER_HOUR;
const SUB_REQUIRED_HISTORY_GRACE_MS = 1 * MS_PER_HOUR;
const UTC8_OFFSET_MS = 8 * MS_PER_HOUR;
const ADJACENT_MAX_GAP_MINUTES = 30;

const DISPATCH_ANOMALY_TYPE_LIST: readonly AnomalyType[] = [
  'TEACHER_ABSENT',
  'TEACHER_LATE',
  'TEACHER_EARLY_LEAVE',
  'STUDENT_ABSENT',
];

const DISPATCH_ANOMALY_TYPES = new Set<string>(DISPATCH_ANOMALY_TYPE_LIST);

type OpsTodoCategory = 'SCHEDULING' | 'RENEWAL' | 'TRANSFER' | 'SALARY' | 'REFUND';

interface OpsTodoCandidate {
  raw: OpsTodoRawItem;
  category: OpsTodoCategory;
  ownerMonitorId: string | null;
  ownerAccountId: string | null;
  isScheduling: boolean;
  isUrgent?: boolean;
  sortTsMs: number;
  searchText: string;
  isCrossGroup: boolean;
}

export interface OpsTodoAggregateAdapterDeps {
  db?: DatabaseService;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  timeslotMapper?: TimeslotMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  courseOrderMapper?: CourseOrderMapper;
  transferOrderMapper?: TransferOrderMapper;
  teacherSalaryReportMapper?: TeacherSalaryReportMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  classMapper?: ClassMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  homeBadgeReadMapper?: HomeBadgeReadMapper;
  now?: () => number;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

function toUtc8Date(nowMs: number): string {
  return new Date(nowMs + UTC8_OFFSET_MS).toISOString().slice(0, 10);
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  for (const value of values) {
    if (value) {
      seen.add(value);
    }
  }
  return [...seen];
}

function parseTimeToMinutes(timeStr: string | undefined): number {
  if (!timeStr) {
    return 0;
  }
  const parts = timeStr.trim().split(':');
  const hours = Number(parts[0] ?? 0);
  const minutes = Number(parts[1] ?? 0);
  return hours * 60 + minutes;
}

function emptyOpsTodoResult(): OpsTodoAggregateRawData {
  return {
    counts: { ALL: 0, SCHEDULING: 0, RENEWAL: 0, REFUND: 0, TRANSFER: 0, SALARY: 0 },
    items: [],
    nextCursor: null,
    hasMore: false,
  };
}

function buildSchedulingSearchText(
  studentNickname: string | undefined,
  studentEnglishName: string | undefined,
  teacherDisplayName: string | undefined,
  ownerMonitorName: string | null,
  lessonDate: string | undefined
): string {
  return [studentNickname, studentEnglishName, teacherDisplayName, ownerMonitorName, lessonDate]
    .filter((part): part is string => Boolean(part))
    .join(' ')
    .toLowerCase();
}

/**
 * Real L5 read adapter aggregating monitor/admin Tab 3 ops todos from existing source
 * entities (substitution tickets, daily dispatch anomalies, pending course orders, transfer
 * orders, and weekly salary reports), and exposing the same-source red-dot badge probes.
 *
 * REFUND stays hard-zero and ABNORMAL_ROLLBACK is badge-only (not listed) by product decision.
 */
export class OpsTodoAggregateAdapter implements OpsTodoAggregatePort {
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly transferOrderMapper: TransferOrderMapper;
  private readonly teacherSalaryReportMapper: TeacherSalaryReportMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly homeBadgeReadMapper: HomeBadgeReadMapper;
  private readonly now: () => number;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;

  readonly opsBadgeProbes: OpsBadgeProbePorts;

  constructor(deps: OpsTodoAggregateAdapterDeps = {}) {
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.transferOrderMapper = deps.transferOrderMapper ?? new TransferOrderMapper(deps.db);
    this.teacherSalaryReportMapper =
      deps.teacherSalaryReportMapper ?? new TeacherSalaryReportMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.homeBadgeReadMapper = deps.homeBadgeReadMapper ?? new HomeBadgeReadMapper(deps.db);
    this.now = deps.now ?? (() => Date.now());
    this.entityDisplayCacheService = deps.entityDisplayCacheService;

    this.opsBadgeProbes = {
      resolveOpsBadges: (input: OpsBadgeScopeInput) => this.resolveOpsBadges(input),
      dispatch: {
        hasPendingDispatchBadge: (monitorProfileId?: string) =>
          this.hasPendingDispatchBadge(monitorProfileId),
      },
      courseOrders: {
        hasPendingBadge: (monitorProfileId?: string) =>
          this.hasPendingCourseOrderBadge(monitorProfileId),
      },
      refundOrders: {
        hasPendingBadge: async () => false,
      },
      transfers: {
        hasPendingMonitorBadge: (monitorProfileId: string) =>
          this.hasPendingMonitorTransferBadge(monitorProfileId),
        hasPendingAdminAuditBadge: () => this.hasPendingAdminTransferAuditBadge(),
        hasAbnormalRollbackBadge: () => this.hasAbnormalRollbackBadge(),
      },
      weeklySettlements: {
        hasPendingPayoutBadge: () => this.hasPendingSalaryPayoutBadge(),
      },
    };
  }

  async getOpsTodos(params: {
    role: 'monitor' | 'admin';
    accountId: string;
    monitorProfileId?: string;
    nowMs: number;
    query: MonitorOpsTodosQueryInput | AdminOpsTodosQueryInput;
  }): Promise<OpsTodoAggregateRawData> {
    const { role, monitorProfileId, nowMs, query } = params;

    const scope = await this.resolveScope(role, monitorProfileId, query);
    if (!scope) {
      return emptyOpsTodoResult();
    }

    const [
      tickets,
      activeAnomalies,
      orderCandidates,
      transferCandidates,
      salaryReports,
      teachers,
      monitors,
      groupMakeupData,
    ] = await Promise.all([
      this.substitutionTicketMapper.findActivePendingTicketsForTab3(),
      this.attendanceAnomalyMapper.list({ status: 'ACTIVE' }),
      this.loadCourseOrders(role, scope),
      this.loadTransfers(role, scope),
      role === 'admin' ? this.loadSalaryReports() : Promise.resolve([]),
      this.teacherProfileMapper.findAllWithDetails(),
      this.monitorProfileMapper.findAllActiveMinimal(),
      this.loadGroupMakeupClasses(role, scope),
    ]);

    const teacherById = new Map(teachers.map((t) => [t.id, t]));
    const monitorById = new Map(monitors.map((m) => [m.id, m]));
    const monitorByAccountId = new Map(monitors.map((m) => [m.accountId, m]));

    const tsIds = uniqueStrings([
      ...tickets.map((t) => t.timeslotId),
      ...activeAnomalies.map((a) => a.timeslotId),
    ]);
    const timeslots = await this.timeslotMapper.findByIds(tsIds);
    const tsById = new Map(timeslots.map((t) => [t.id, t]));

    const classIds = uniqueStrings(
      timeslots.filter((t) => t.slotKind === 'GROUP' && t.classId).map((t) => t.classId)
    );
    const classById = await this.classMapper.findByIds(classIds);

    const studentIds = uniqueStrings([
      ...orderCandidates.map((o) => o.studentProfileId),
      ...timeslots.map((t) => t.actualStudentProfileId ?? t.studentProfileId),
    ]);
    const studentNames = await this.loadStudentNames(studentIds);

    const candidates: OpsTodoCandidate[] = [];
    this.collectSubRequired(
      candidates,
      tickets,
      tsById,
      classById,
      teacherById,
      monitorById,
      studentNames,
      nowMs
    );
    this.collectDailyDispatch(
      candidates,
      activeAnomalies,
      tsById,
      classById,
      teacherById,
      monitorById,
      studentNames,
      nowMs
    );
    this.collectGroupMakeup(
      candidates,
      groupMakeupData.classes,
      groupMakeupData.unscheduledCounts,
      teacherById,
      monitorById
    );
    this.collectCourseOrders(
      candidates,
      orderCandidates,
      monitorByAccountId,
      teacherById,
      studentNames
    );
    this.collectTransfers(candidates, transferCandidates, monitorByAccountId);
    if (role === 'admin') {
      this.collectSalaryReports(candidates, salaryReports, teacherById, monitorById);
    }

    const scoped = this.applyScope(candidates, role, scope, nowMs);
    const mergedSub = this.mergeSubRequiredSlots(scoped);
    const normalized = this.mergeGroupDoubleSlots(mergedSub);

    const keyword = query.keyword?.trim().toLowerCase();
    const keywordFiltered = keyword
      ? normalized.filter((c) => c.searchText.includes(keyword))
      : normalized;

    const counts = this.computeCounts(keywordFiltered);
    const categoryFiltered = this.applyCategory(keywordFiltered, query.category);
    categoryFiltered.sort(compareCandidates);

    const { items, nextCursor, hasMore } = this.paginate(
      categoryFiltered,
      query,
      query.limit
    );

    return {
      counts,
      items: items.map((c) => this.toPublicRawItem(c)),
      nextCursor,
      hasMore,
    };
  }

  // =========================================================================
  // Scope resolution
  // =========================================================================

  private async resolveScope(
    role: 'monitor' | 'admin',
    monitorProfileId: string | undefined,
    query: MonitorOpsTodosQueryInput | AdminOpsTodosQueryInput
  ): Promise<ResolvedScope | null> {
    if (role === 'monitor') {
      if (!monitorProfileId) {
        return null;
      }
      const monitor = await this.monitorProfileMapper.findById(monitorProfileId);
      if (!monitor?.accountId) {
        return null;
      }
      const q = query as MonitorOpsTodosQueryInput;
      return {
        kind: 'monitor',
        monitorProfileId,
        accountId: monitor.accountId,
        ownership: q.ownership,
      };
    }

    const q = query as AdminOpsTodosQueryInput;
    if (q.monitorScope === 'MINE') {
      const mineId = monitorProfileId;
      if (!mineId) {
        return null;
      }
      const mine = await this.monitorProfileMapper.findById(mineId);
      if (!mine?.accountId) {
        return null;
      }
      return {
        kind: 'admin',
        targetMonitorProfileId: mineId,
        targetAccountId: mine.accountId,
      };
    }
    if (q.monitorScope === 'SPECIFIC') {
      const specificId = q.monitorProfileId;
      if (!specificId) {
        return null;
      }
      const specific = await this.monitorProfileMapper.findById(specificId);
      if (!specific?.accountId) {
        return null;
      }
      return {
        kind: 'admin',
        targetMonitorProfileId: specificId,
        targetAccountId: specific.accountId,
      };
    }
    return { kind: 'admin' };
  }

  // =========================================================================
  // Source loaders
  // =========================================================================

  private async loadCourseOrders(
    role: 'monitor' | 'admin',
    scope: ResolvedScope
  ): Promise<CourseOrderRecord[]> {
    const holderAccountId =
      role === 'monitor' ? scope.accountId : scope.targetAccountId;
    const results: CourseOrderRecord[] = [];
    const pageSize = 200;
    const maxTotal = 5000;
    let offset = 0;
    while (results.length < maxTotal) {
      const page = await this.courseOrderMapper.listByFilter({
        status: 'PENDING_CONFIRM',
        ...(holderAccountId ? { holderAccountId } : {}),
        limit: pageSize,
        offset,
      });
      results.push(...page);
      if (page.length < pageSize) {
        break;
      }
      offset += pageSize;
    }
    return results;
  }

  private async loadTransfers(
    role: 'monitor' | 'admin',
    scope: ResolvedScope
  ): Promise<TransferOrderRecord[]> {
    if (role === 'monitor') {
      const all = await this.transferOrderMapper.list({ holderAccountId: scope.accountId });
      return all.filter(
        (t) => t.status === 'DRAFT_PENDING_PAY' || t.status === 'PENDING_CONFIRM'
      );
    }
    return this.transferOrderMapper.list({ status: 'PENDING_CONFIRM' });
  }

  private async loadSalaryReports(): Promise<TeacherSalaryReportRecord[]> {
    const [drafts, ready] = await Promise.all([
      this.teacherSalaryReportMapper.list({ status: 'DRAFT_REVIEW' }),
      this.teacherSalaryReportMapper.list({ status: 'READY_TO_PAY' }),
    ]);
    return [...drafts, ...ready];
  }

  private async loadGroupMakeupClasses(
    role: 'monitor' | 'admin',
    scope: ResolvedScope
  ): Promise<{ classes: GroupClassRecord[]; unscheduledCounts: Map<string, number> }> {
    if (
      typeof this.classMapper.listByFilter !== 'function' ||
      typeof this.timeslotMapper.countUnscheduledByClasses !== 'function'
    ) {
      return { classes: [], unscheduledCounts: new Map() };
    }
    const monitorProfileId =
      role === 'monitor' ? scope.monitorProfileId : scope.targetMonitorProfileId;
    const classes = await this.classMapper.listByFilter({
      status: 'ACTIVE',
      ...(monitorProfileId ? { monitorProfileId } : {}),
    });
    if (classes.length === 0) {
      return { classes: [], unscheduledCounts: new Map() };
    }
    const unscheduledCounts = await this.timeslotMapper.countUnscheduledByClasses(
      classes.map((c) => c.id)
    );
    return { classes, unscheduledCounts };
  }

  // =========================================================================
  // Collectors
  // =========================================================================

  private collectSubRequired(
    out: OpsTodoCandidate[],
    tickets: SubstitutionTicketRecord[],
    tsById: Map<string, TimeslotRecord>,
    classById: Map<string, GroupClassRecord>,
    teacherById: Map<string, TeacherProfileWithDetailsRecord>,
    monitorById: Map<string, MonitorProfileMinimal>,
    studentNames: Map<string, { englishName: string; nickname: string }>,
    nowMs: number
  ): void {
    for (const ticket of tickets) {
      const ts = tsById.get(ticket.timeslotId);
      if (!ts || ts.status !== 'SCHEDULED' || ts.leaveState !== 'PENDING_REASSIGN') {
        continue;
      }
      const lessonStartMs = ts.lessonStartAt?.getTime();
      if (lessonStartMs === undefined) {
        continue;
      }
      if (lessonStartMs < nowMs - SUB_REQUIRED_HISTORY_GRACE_MS) {
        continue;
      }

      const owner = this.resolveSchedulingOwner(ts, teacherById, classById, monitorById);
      const teacherId = ts.currentTeacherId ?? ts.originalTeacherId ?? undefined;
      const teacherName = this.resolveTeacherName(ts, teacherById);
      const studentId = ts.actualStudentProfileId ?? ts.studentProfileId ?? undefined;
      const student = studentId ? studentNames.get(studentId) : undefined;
      const isGroup = ts.slotKind === 'GROUP';
      const cls = isGroup && ts.classId ? classById.get(ts.classId) : undefined;
      const slots: OpsTodoSlotItemDto[] | undefined =
        ts.slotStartAt && ts.slotEndAt
          ? [
              {
                tsId: ts.id,
                ticketId: ticket.id,
                startTime: ts.slotStartAt,
                endTime: ts.slotEndAt,
              },
            ]
          : undefined;

      const raw: OpsTodoRawItem = {
        todoId: ticket.id,
        tsId: ts.id,
        timeslotIds: [ts.id],
        ticketIds: [ticket.id],
        lessonCount: 1,
        ...(slots ? { slots } : {}),
        isGroup,
        ...(cls?.name ? { className: cls.name } : {}),
        tierRank: 1,
        severity: 'urgent',
        todoType: 'SUB_REQUIRED',
        isCrossGroupRescue: false,
        ownerMonitorName: owner.name,
        studentNickname: student?.nickname,
        teacherDisplayName: teacherName,
        lessonDate: ts.lessonDate ?? undefined,
        startTime: ts.slotStartAt ?? undefined,
        endTime: ts.slotEndAt ?? undefined,
        rescueAllowed: true,
        category: 'SCHEDULING',
        ...(ts.slotKind === 'ONE_ON_ONE' && studentId ? { studentProfileId: studentId } : {}),
        ...(ts.slotKind === 'GROUP' && ts.classId ? { classId: ts.classId } : {}),
        ...(teacherId ? { teacherId } : {}),
        lessonStartAtMs: lessonStartMs,
        ownerMonitorId: owner.id,
      };

      out.push({
        raw,
        category: 'SCHEDULING',
        ownerMonitorId: owner.id,
        ownerAccountId: null,
        isScheduling: true,
        sortTsMs: lessonStartMs,
        searchText: buildSchedulingSearchText(
          student?.nickname,
          student?.englishName,
          teacherName,
          owner.name,
          ts.lessonDate ?? undefined
        ),
        isCrossGroup: false,
      });
    }
  }

  private collectDailyDispatch(
    out: OpsTodoCandidate[],
    anomalies: AttendanceAnomalyRecord[],
    tsById: Map<string, TimeslotRecord>,
    classById: Map<string, GroupClassRecord>,
    teacherById: Map<string, TeacherProfileWithDetailsRecord>,
    monitorById: Map<string, MonitorProfileMinimal>,
    studentNames: Map<string, { englishName: string; nickname: string }>,
    nowMs: number
  ): void {
    const todayUtc8 = toUtc8Date(nowMs);
    const dispatchTsIds = new Set<string>();

    for (const anomaly of anomalies) {
      if (!DISPATCH_ANOMALY_TYPES.has(anomaly.anomalyType)) {
        continue;
      }
      const ts = tsById.get(anomaly.timeslotId);
      if (!ts || ts.lessonDate !== todayUtc8) {
        continue;
      }
      dispatchTsIds.add(ts.id);
    }

    for (const tsId of dispatchTsIds) {
      const ts = tsById.get(tsId);
      if (!ts) {
        continue;
      }
      const lessonStartMs = ts.lessonStartAt?.getTime() ?? nowMs;
      const owner = this.resolveSchedulingOwner(ts, teacherById, classById, monitorById);
      const teacherId = ts.currentTeacherId ?? ts.originalTeacherId ?? undefined;
      const teacherName = this.resolveTeacherName(ts, teacherById);
      const studentId = ts.actualStudentProfileId ?? ts.studentProfileId ?? undefined;
      const student = studentId ? studentNames.get(studentId) : undefined;

      const raw: OpsTodoRawItem = {
        todoId: ts.id,
        tsId: ts.id,
        tierRank: 1,
        severity: 'urgent',
        todoType: 'DAILY_DISPATCH',
        isCrossGroupRescue: false,
        ownerMonitorName: owner.name,
        studentNickname: student?.nickname,
        teacherDisplayName: teacherName,
        lessonDate: ts.lessonDate ?? undefined,
        startTime: ts.slotStartAt ?? undefined,
        endTime: ts.slotEndAt ?? undefined,
        rescueAllowed: true,
        category: 'SCHEDULING',
        ...(ts.slotKind === 'ONE_ON_ONE' && studentId ? { studentProfileId: studentId } : {}),
        ...(ts.slotKind === 'GROUP' && ts.classId ? { classId: ts.classId } : {}),
        ...(teacherId ? { teacherId } : {}),
        lessonStartAtMs: lessonStartMs,
        ownerMonitorId: owner.id,
      };

      out.push({
        raw,
        category: 'SCHEDULING',
        ownerMonitorId: owner.id,
        ownerAccountId: null,
        isScheduling: true,
        sortTsMs: lessonStartMs,
        searchText: buildSchedulingSearchText(
          student?.nickname,
          student?.englishName,
          teacherName,
          owner.name,
          ts.lessonDate ?? undefined
        ),
        isCrossGroup: false,
      });
    }
  }

  private collectGroupMakeup(
    out: OpsTodoCandidate[],
    classes: GroupClassRecord[],
    unscheduledCounts: Map<string, number>,
    teacherById: Map<string, TeacherProfileWithDetailsRecord>,
    monitorById: Map<string, MonitorProfileMinimal>
  ): void {
    for (const cls of classes) {
      const unscheduledCount = unscheduledCounts.get(cls.id) ?? 0;
      if (unscheduledCount <= 0) {
        continue;
      }
      const ownerMonitor = monitorById.get(cls.monitorProfileId) ?? null;
      const teacher = cls.teacherProfileId ? teacherById.get(cls.teacherProfileId) : undefined;
      const classLabel = cls.shortName || cls.name;

      const raw: OpsTodoRawItem = {
        todoId: cls.id,
        tierRank: 1,
        severity: 'urgent',
        todoType: 'GROUP_MAKEUP',
        isCrossGroupRescue: false,
        ownerMonitorName: ownerMonitor?.displayName ?? null,
        studentNickname: classLabel,
        teacherDisplayName: teacher?.displayName,
        rescueAllowed: false,
        category: 'SCHEDULING',
        classId: cls.id,
        ...(cls.teacherProfileId ? { teacherId: cls.teacherProfileId } : {}),
        ownerMonitorId: cls.monitorProfileId,
      };

      out.push({
        raw,
        category: 'SCHEDULING',
        ownerMonitorId: cls.monitorProfileId,
        ownerAccountId: ownerMonitor?.accountId ?? null,
        isScheduling: true,
        isUrgent: true,
        sortTsMs: cls.createdAt.getTime(),
        searchText: [cls.shortName, cls.name, teacher?.displayName, ownerMonitor?.displayName, cls.id]
          .filter((part): part is string => Boolean(part))
          .join(' ')
          .toLowerCase(),
        isCrossGroup: false,
      });
    }
  }

  private collectCourseOrders(
    out: OpsTodoCandidate[],
    orders: CourseOrderRecord[],
    monitorByAccountId: Map<string, MonitorProfileMinimal>,
    teacherById: Map<string, TeacherProfileWithDetailsRecord>,
    studentNames: Map<string, { englishName: string; nickname: string }>
  ): void {
    for (const order of orders) {
      const owner = monitorByAccountId.get(order.holderAccountId) ?? null;
      const student = order.studentProfileId
        ? studentNames.get(order.studentProfileId)
        : undefined;
      const teacherName = order.intendedTeacherProfileId
        ? teacherById.get(order.intendedTeacherProfileId)?.displayName
        : undefined;
      const todoType =
        order.source === 'AUTO_RENEWAL' || order.source === 'PRE_SCHEDULED'
          ? 'RENEWAL'
          : 'COURSE_ORDER';
      const isOverdueProofPending =
        order.source === 'PRE_SCHEDULED' &&
        order.hasProof === true &&
        order.overdueCancelAt !== null &&
        order.overdueCancelAt.getTime() <= this.now();
      const isUrgentRenewal =
        (order.source === 'AUTO_RENEWAL' &&
          (order.holdSkipReason === 'ZERO_FREE_WEEKS' ||
            order.holdSkipReason === 'PARTIAL_CONFLICT_SKIPPED')) ||
        isOverdueProofPending;

      const raw: OpsTodoRawItem = {
        todoId: order.id,
        tierRank: isUrgentRenewal ? 1 : 4,
        severity: isUrgentRenewal ? 'urgent' : 'warning',
        todoType,
        isCrossGroupRescue: false,
        ownerMonitorName: owner?.displayName ?? null,
        studentNickname: student?.nickname,
        teacherDisplayName: teacherName,
        rescueAllowed: false,
        category: 'RENEWAL',
        ...(order.studentProfileId ? { studentProfileId: order.studentProfileId } : {}),
        ...(order.classId ? { classId: order.classId } : {}),
        ...(order.intendedTeacherProfileId
          ? { teacherId: order.intendedTeacherProfileId }
          : {}),
        orderId: order.id,
        ...(order.overdueCancelAt ? { overdueAt: order.overdueCancelAt.toISOString() } : {}),
        ...(order.hasProof ? { badgeCode: 'RENEWAL_PROOF_PENDING_REVIEW' } : {}),
        ownerMonitorId: owner?.id ?? null,
      };

      out.push({
        raw,
        category: 'RENEWAL',
        ownerMonitorId: owner?.id ?? null,
        ownerAccountId: order.holderAccountId,
        isScheduling: false,
        ...(isUrgentRenewal ? { isUrgent: true } : {}),
        sortTsMs: order.createdAt.getTime(),
        searchText: [
          student?.nickname,
          student?.englishName,
          teacherName,
          owner?.displayName,
          order.id,
        ]
          .filter((part): part is string => Boolean(part))
          .join(' ')
          .toLowerCase(),
        isCrossGroup: false,
      });
    }
  }

  private collectTransfers(
    out: OpsTodoCandidate[],
    transfers: TransferOrderRecord[],
    monitorByAccountId: Map<string, MonitorProfileMinimal>
  ): void {
    for (const transfer of transfers) {
      const owner = monitorByAccountId.get(transfer.holderAccountId) ?? null;

      const raw: OpsTodoRawItem = {
        todoId: transfer.id,
        tierRank: 4,
        severity: 'warning',
        todoType: transfer.status === 'PENDING_CONFIRM' ? 'TRANSFER_AUDIT' : 'TRANSFER_SUBMIT',
        isCrossGroupRescue: false,
        ownerMonitorName: owner?.displayName ?? null,
        rescueAllowed: false,
        category: 'TRANSFER',
        transferOrderId: transfer.id,
        ...(transfer.dueAt ? { overdueAt: transfer.dueAt.toISOString() } : {}),
        ownerMonitorId: owner?.id ?? null,
      };

      out.push({
        raw,
        category: 'TRANSFER',
        ownerMonitorId: owner?.id ?? null,
        ownerAccountId: transfer.holderAccountId,
        isScheduling: false,
        sortTsMs: transfer.createdAt.getTime(),
        searchText: [owner?.displayName, transfer.orderNo, transfer.weekStartDate ?? undefined]
          .filter((part): part is string => Boolean(part))
          .join(' ')
          .toLowerCase(),
        isCrossGroup: false,
      });
    }
  }

  private collectSalaryReports(
    out: OpsTodoCandidate[],
    reports: TeacherSalaryReportRecord[],
    teacherById: Map<string, TeacherProfileWithDetailsRecord>,
    monitorById: Map<string, MonitorProfileMinimal>
  ): void {
    for (const report of reports) {
      const teacher = report.teacherId ? teacherById.get(report.teacherId) : undefined;
      const ownerMonitorId = teacher?.monitorProfileId ?? null;
      const ownerMonitorName = ownerMonitorId
        ? monitorById.get(ownerMonitorId)?.displayName ?? null
        : null;

      const raw: OpsTodoRawItem = {
        todoId: report.id,
        tierRank: 4,
        severity: 'warning',
        todoType: 'WEEKLY_SETTLEMENT',
        isCrossGroupRescue: false,
        ownerMonitorName,
        teacherDisplayName: teacher?.displayName,
        rescueAllowed: false,
        category: 'SALARY',
        salaryReportId: report.id,
        ...(report.teacherId ? { teacherId: report.teacherId } : {}),
        ownerMonitorId,
      };

      out.push({
        raw,
        category: 'SALARY',
        ownerMonitorId,
        ownerAccountId: null,
        isScheduling: false,
        sortTsMs: report.createdAt.getTime(),
        searchText: [
          teacher?.displayName,
          ownerMonitorName,
          report.reportNo,
          report.weekStartDate,
        ]
          .filter((part): part is string => Boolean(part))
          .join(' ')
          .toLowerCase(),
        isCrossGroup: false,
      });
    }
  }

  // =========================================================================
  // Scope / tier / severity
  // =========================================================================

  private applyScope(
    candidates: OpsTodoCandidate[],
    role: 'monitor' | 'admin',
    scope: ResolvedScope,
    nowMs: number
  ): OpsTodoCandidate[] {
    const result: OpsTodoCandidate[] = [];

    for (const candidate of candidates) {
      if (role === 'monitor') {
        const isOwn = candidate.isScheduling
          ? candidate.ownerMonitorId === scope.monitorProfileId
          : candidate.ownerAccountId === scope.accountId;

        if (scope.ownership === 'mine') {
          if (!isOwn) {
            continue;
          }
          this.assignTier(candidate, nowMs, true);
          result.push(candidate);
          continue;
        }

        if (isOwn) {
          this.assignTier(candidate, nowMs, true);
          result.push(candidate);
        } else if (
          candidate.isScheduling &&
          candidate.raw.lessonStartAtMs !== undefined &&
          candidate.raw.lessonStartAtMs - nowMs < CROSS_GROUP_RESCUE_WINDOW_MS &&
          candidate.raw.lessonStartAtMs - nowMs >= -SUB_REQUIRED_HISTORY_GRACE_MS
        ) {
          candidate.isCrossGroup = true;
          candidate.raw.isCrossGroupRescue = true;
          candidate.raw.rescueAllowed = true;
          this.assignTier(candidate, nowMs, false);
          result.push(candidate);
        }
        continue;
      }

      // admin: school-wide, MINE, or SPECIFIC scope
      if (candidate.isScheduling || candidate.category === 'SALARY') {
        if (
          scope.targetMonitorProfileId !== undefined &&
          candidate.ownerMonitorId !== scope.targetMonitorProfileId
        ) {
          continue;
        }
      } else if (
        scope.targetAccountId !== undefined &&
        candidate.ownerAccountId !== scope.targetAccountId
      ) {
        continue;
      }
      this.assignTier(candidate, nowMs, true);
      result.push(candidate);
    }

    return result;
  }

  private assignTier(candidate: OpsTodoCandidate, nowMs: number, own: boolean): void {
    if (candidate.isUrgent) {
      candidate.raw.tierRank = 1;
      candidate.raw.severity = 'urgent';
      return;
    }
    if (!candidate.isScheduling) {
      candidate.raw.tierRank = 4;
      candidate.raw.severity = 'warning';
      return;
    }
    const startMs = candidate.raw.lessonStartAtMs;
    if (
      startMs !== undefined &&
      startMs - nowMs < CROSS_GROUP_RESCUE_WINDOW_MS &&
      startMs - nowMs >= -SUB_REQUIRED_HISTORY_GRACE_MS
    ) {
      candidate.raw.tierRank = own ? 1 : 2;
      candidate.raw.severity = 'urgent';
      return;
    }
    candidate.raw.tierRank = 3;
    candidate.raw.severity = 'warning';
  }

  private mergeSubRequiredSlots(candidates: OpsTodoCandidate[]): OpsTodoCandidate[] {
    const others = candidates.filter((c) => c.raw.todoType !== 'SUB_REQUIRED');
    const subItems = candidates.filter((c) => c.raw.todoType === 'SUB_REQUIRED');

    const buckets = new Map<string, OpsTodoCandidate[]>();
    const nonMergeable: OpsTodoCandidate[] = [];

    for (const candidate of subItems) {
      const slotKindKey = candidate.raw.isGroup ? 'GROUP' : 'ONE_ON_ONE';
      const targetId = candidate.raw.isGroup
        ? candidate.raw.classId
        : candidate.raw.studentProfileId;
      if (
        !candidate.raw.teacherId ||
        !candidate.raw.lessonDate ||
        !targetId ||
        !candidate.raw.startTime ||
        !candidate.raw.endTime
      ) {
        nonMergeable.push(candidate);
        continue;
      }
      // Include visibility scope in the bucket key so cross-group <3h cards never merge with own slots.
      const scopeKey = candidate.isCrossGroup ? 'CROSS' : 'OWN';
      const key = `${scopeKey}|${candidate.raw.teacherId}|${candidate.raw.lessonDate}|${slotKindKey}|${targetId}`;
      const bucket = buckets.get(key) ?? [];
      bucket.push(candidate);
      buckets.set(key, bucket);
    }

    const merged: OpsTodoCandidate[] = [];
    for (const bucket of buckets.values()) {
      bucket.sort(compareSubRequiredByStartThenTicketId);
      let run: OpsTodoCandidate[] = [];
      for (const candidate of bucket) {
        const prev = run[run.length - 1];
        if (prev && prev.raw.endTime === candidate.raw.startTime) {
          run.push(candidate);
        } else {
          if (run.length > 0) {
            merged.push(mergeOneSubRequiredRun(run));
          }
          run = [candidate];
        }
      }
      if (run.length > 0) {
        merged.push(mergeOneSubRequiredRun(run));
      }
    }

    return [...merged, ...nonMergeable, ...others];
  }

  private mergeGroupDoubleSlots(candidates: OpsTodoCandidate[]): OpsTodoCandidate[] {
    const others = candidates.filter(
      (c) => !c.isScheduling || c.raw.todoType === 'SUB_REQUIRED'
    );
    const groupable = candidates.filter(
      (c) =>
        c.isScheduling &&
        c.raw.todoType !== 'SUB_REQUIRED' &&
        Boolean(c.raw.classId && c.raw.lessonDate && c.raw.startTime)
    );
    const nonGroupable = candidates.filter(
      (c) =>
        c.isScheduling &&
        c.raw.todoType !== 'SUB_REQUIRED' &&
        !(c.raw.classId && c.raw.lessonDate && c.raw.startTime)
    );

    const buckets = new Map<string, OpsTodoCandidate[]>();
    for (const candidate of groupable) {
      const key = `${candidate.raw.classId}|${candidate.raw.lessonDate}|${candidate.raw.todoType}`;
      const bucket = buckets.get(key) ?? [];
      bucket.push(candidate);
      buckets.set(key, bucket);
    }

    const merged: OpsTodoCandidate[] = [];
    for (const bucket of buckets.values()) {
      bucket.sort(
        (a, b) =>
          parseTimeToMinutes(a.raw.startTime) - parseTimeToMinutes(b.raw.startTime)
      );
      let run: OpsTodoCandidate[] = [];
      for (const candidate of bucket) {
        const prev = run[run.length - 1];
        if (
          prev &&
          parseTimeToMinutes(candidate.raw.startTime) -
            parseTimeToMinutes(prev.raw.endTime ?? prev.raw.startTime) <=
            ADJACENT_MAX_GAP_MINUTES
        ) {
          run.push(candidate);
        } else {
          if (run.length > 0) {
            merged.push(mergeOneRun(run));
          }
          run = [candidate];
        }
      }
      if (run.length > 0) {
        merged.push(mergeOneRun(run));
      }
    }

    return [...merged, ...nonGroupable, ...others];
  }

  private computeCounts(candidates: OpsTodoCandidate[]): Record<string, number> {
    const counts: Record<string, number> = {
      ALL: 0,
      SCHEDULING: 0,
      RENEWAL: 0,
      REFUND: 0,
      TRANSFER: 0,
      SALARY: 0,
    };
    for (const candidate of candidates) {
      counts.ALL += 1;
      counts[candidate.category] = (counts[candidate.category] ?? 0) + 1;
    }
    return counts;
  }

  private applyCategory(
    candidates: OpsTodoCandidate[],
    category: string | undefined
  ): OpsTodoCandidate[] {
    if (!category || category === 'ALL') {
      return candidates;
    }
    return candidates.filter((c) => c.category === category);
  }

  private paginate(
    sorted: OpsTodoCandidate[],
    query: MonitorOpsTodosQueryInput | AdminOpsTodosQueryInput,
    limit: number
  ): {
    items: OpsTodoCandidate[];
    nextCursor: OpsTodoKeysetCursor | null;
    hasMore: boolean;
  } {
    let startIndex = 0;
    const cursor = (query as { cursorTier?: number; cursorTs?: string; cursorId?: string }) ?? {};

    if (cursor.cursorTier !== undefined && cursor.cursorTs && cursor.cursorId) {
      const cursorSortTsMs = Date.parse(cursor.cursorTs);
      for (let i = 0; i < sorted.length; i += 1) {
        const c = sorted[i];
        if (compareToCursor(c, cursor.cursorTier, cursorSortTsMs, cursor.cursorId) > 0) {
          startIndex = i;
          break;
        }
        startIndex = i + 1;
      }
    }

    const page = sorted.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < sorted.length;
    const last = page[page.length - 1];
    const nextCursor: OpsTodoKeysetCursor | null =
      hasMore && last
        ? {
            tierRank: last.raw.tierRank,
            sortTs: toIso(last.sortTsMs),
            itemId: last.raw.todoId,
          }
        : null;

    return { items: page, nextCursor, hasMore };
  }

  private toPublicRawItem(candidate: OpsTodoCandidate): OpsTodoRawItem {
    const raw = candidate.raw;
    if (!candidate.isCrossGroup) {
      return raw;
    }
    // Cross-group rescue items only expose the safe display whitelist; strip navigation ids.
    return {
      ...raw,
      studentProfileId: undefined,
      classId: undefined,
      teacherId: undefined,
      orderId: undefined,
      transferOrderId: undefined,
      salaryReportId: undefined,
    };
  }

  // =========================================================================
  // Ownership / naming helpers
  // =========================================================================

  private async loadStudentNames(
    studentIds: string[]
  ): Promise<Map<string, { englishName: string; nickname: string }>> {
    if (studentIds.length === 0) {
      return new Map();
    }
    if (this.entityDisplayCacheService) {
      const cached = await this.entityDisplayCacheService.getStudentDisplayByIds(studentIds);
      const result = new Map<string, { englishName: string; nickname: string }>();
      for (const [id, entry] of cached.entries()) {
        result.set(id, {
          englishName: entry.canonicalEnglishName,
          nickname: entry.canonicalEnglishName,
        });
      }
      return result;
    }
    return this.studentProfileMapper.findNamesByIds(studentIds);
  }

  private resolveSchedulingOwner(
    ts: TimeslotRecord,
    teacherById: Map<string, TeacherProfileWithDetailsRecord>,
    classById: Map<string, GroupClassRecord>,
    monitorById: Map<string, MonitorProfileMinimal>
  ): { id: string | null; name: string | null } {
    if (ts.slotKind === 'GROUP' && ts.classId) {
      const cls = classById.get(ts.classId);
      const monitorId = cls?.monitorProfileId ?? null;
      return {
        id: monitorId,
        name: monitorId ? monitorById.get(monitorId)?.displayName ?? null : null,
      };
    }
    const teacherId = ts.currentTeacherId ?? ts.originalTeacherId;
    const teacher = teacherId ? teacherById.get(teacherId) : undefined;
    const monitorId = teacher?.monitorProfileId ?? null;
    return {
      id: monitorId,
      name:
        teacher?.monitorDisplayName ??
        (monitorId ? monitorById.get(monitorId)?.displayName ?? null : null),
    };
  }

  private resolveTeacherName(
    ts: TimeslotRecord,
    teacherById: Map<string, TeacherProfileWithDetailsRecord>
  ): string | undefined {
    const teacherId = ts.currentTeacherId ?? ts.originalTeacherId;
    return teacherId ? teacherById.get(teacherId)?.displayName : undefined;
  }

  // =========================================================================
  // Badge probes (same source as the aggregate list)
  // =========================================================================

  private async resolveOpsBadges(input: OpsBadgeScopeInput): Promise<OpsBadgesDto> {
    const nowMs = this.now();
    const minLessonStartAt = new Date(nowMs - SUB_REQUIRED_HISTORY_GRACE_MS);
    const todayUtc8 = toUtc8Date(nowMs);

    if (input.kind === 'admin') {
      const flags = await this.homeBadgeReadMapper.queryAdminOpsBadges({
        isMasterAdmin: input.isMasterAdmin,
        minLessonStartAt,
        todayUtc8,
        dispatchAnomalyTypes: DISPATCH_ANOMALY_TYPE_LIST,
      });

      return {
        dailyDispatch: flags.hasPendingDispatchTicket || flags.hasTodayDispatchAnomaly,
        courseOrders: flags.hasPendingCourseOrder,
        refundOrders: false,
        monitorTransferSubmit: false,
        adminTransferAudit: flags.hasPendingAdminTransferAudit,
        weeklySettlements: flags.hasPendingSalaryPayout,
        abnormalRollback: flags.hasAbnormalRollback,
      };
    }

    const flags = await this.homeBadgeReadMapper.queryMonitorOpsBadges({
      monitorProfileId: input.monitorProfileId,
      holderAccountId: input.accountId,
      minLessonStartAt,
      todayUtc8,
      dispatchAnomalyTypes: DISPATCH_ANOMALY_TYPE_LIST,
    });

    return {
      dailyDispatch: flags.hasPendingDispatchTicket || flags.hasTodayDispatchAnomaly,
      courseOrders: flags.hasPendingCourseOrder,
      refundOrders: false,
      monitorTransferSubmit: flags.hasPendingMonitorTransfer,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: false,
    };
  }

  private async hasPendingDispatchBadge(monitorProfileId?: string): Promise<boolean> {
    const nowMs = this.now();
    const [tickets, anomalies] = await Promise.all([
      this.substitutionTicketMapper.findActivePendingTicketsForTab3(),
      this.attendanceAnomalyMapper.list({ status: 'ACTIVE' }),
    ]);

    const tsIds = uniqueStrings([
      ...tickets.map((t) => t.timeslotId),
      ...anomalies.map((a) => a.timeslotId),
    ]);
    if (tsIds.length === 0) {
      return false;
    }
    const timeslots = await this.timeslotMapper.findByIds(tsIds);
    const tsById = new Map(timeslots.map((t) => [t.id, t]));

    // Substitution: SCHEDULED + PENDING_REASSIGN and not stale history.
    for (const ticket of tickets) {
      const ts = tsById.get(ticket.timeslotId);
      if (!ts || ts.status !== 'SCHEDULED' || ts.leaveState !== 'PENDING_REASSIGN') {
        continue;
      }
      const startMs = ts.lessonStartAt?.getTime();
      if (startMs === undefined || startMs < nowMs - SUB_REQUIRED_HISTORY_GRACE_MS) {
        continue;
      }
      if (!monitorProfileId) {
        return true;
      }
      const teacherId = ts.currentTeacherId ?? ts.originalTeacherId;
      if (ts.slotKind === 'GROUP') {
        const cls = ts.classId ? await this.classMapper.findById(ts.classId) : null;
        if (cls?.monitorProfileId === monitorProfileId) {
          return true;
        }
      } else {
        const teacher = teacherId ? await this.teacherProfileMapper.findById(teacherId) : null;
        if (teacher?.monitorProfileId === monitorProfileId) {
          return true;
        }
      }
    }

    // Daily dispatch: today (UTC+8) + dispatch anomaly type.
    const todayUtc8 = toUtc8Date(nowMs);
    for (const anomaly of anomalies) {
      if (!DISPATCH_ANOMALY_TYPES.has(anomaly.anomalyType)) {
        continue;
      }
      const ts = tsById.get(anomaly.timeslotId);
      if (!ts || ts.lessonDate !== todayUtc8) {
        continue;
      }
      if (!monitorProfileId) {
        return true;
      }
      const teacherId = ts.currentTeacherId ?? ts.originalTeacherId;
      if (ts.slotKind === 'GROUP') {
        const cls = ts.classId ? await this.classMapper.findById(ts.classId) : null;
        if (cls?.monitorProfileId === monitorProfileId) {
          return true;
        }
      } else {
        const teacher = teacherId ? await this.teacherProfileMapper.findById(teacherId) : null;
        if (teacher?.monitorProfileId === monitorProfileId) {
          return true;
        }
      }
    }

    return false;
  }

  private async hasPendingCourseOrderBadge(monitorProfileId?: string): Promise<boolean> {
    if (monitorProfileId) {
      const monitor = await this.monitorProfileMapper.findById(monitorProfileId);
      if (!monitor?.accountId) {
        return false;
      }
      const orders = await this.courseOrderMapper.listByFilter({
        status: 'PENDING_CONFIRM',
        holderAccountId: monitor.accountId,
        limit: 1,
      });
      return orders.length > 0;
    }
    const orders = await this.courseOrderMapper.listByFilter({
      status: 'PENDING_CONFIRM',
      limit: 1,
    });
    return orders.length > 0;
  }

  private async hasPendingMonitorTransferBadge(monitorProfileId: string): Promise<boolean> {
    const monitor = await this.monitorProfileMapper.findById(monitorProfileId);
    if (!monitor?.accountId) {
      return false;
    }
    const transfers = await this.transferOrderMapper.list({ holderAccountId: monitor.accountId });
    return transfers.some(
      (t) => t.status === 'DRAFT_PENDING_PAY' || t.status === 'PENDING_CONFIRM'
    );
  }

  private async hasPendingAdminTransferAuditBadge(): Promise<boolean> {
    const transfers = await this.transferOrderMapper.list({ status: 'PENDING_CONFIRM' });
    return transfers.length > 0;
  }

  private async hasAbnormalRollbackBadge(): Promise<boolean> {
    const anomalies = await this.attendanceAnomalyMapper.list({ status: 'ACTIVE' });
    return anomalies.length > 0;
  }

  private async hasPendingSalaryPayoutBadge(): Promise<boolean> {
    const [drafts, ready] = await Promise.all([
      this.teacherSalaryReportMapper.list({ status: 'DRAFT_REVIEW' }),
      this.teacherSalaryReportMapper.list({ status: 'READY_TO_PAY' }),
    ]);
    return drafts.length > 0 || ready.length > 0;
  }
}

interface ResolvedScope {
  kind: 'monitor' | 'admin';
  monitorProfileId?: string;
  accountId?: string;
  ownership?: 'all' | 'mine';
  targetMonitorProfileId?: string;
  targetAccountId?: string;
}

function compareCandidates(a: OpsTodoCandidate, b: OpsTodoCandidate): number {
  if (a.raw.tierRank !== b.raw.tierRank) {
    return a.raw.tierRank - b.raw.tierRank;
  }
  if (a.sortTsMs !== b.sortTsMs) {
    return a.sortTsMs - b.sortTsMs;
  }
  return a.raw.todoId < b.raw.todoId ? -1 : a.raw.todoId > b.raw.todoId ? 1 : 0;
}

function compareSubRequiredByStartThenTicketId(a: OpsTodoCandidate, b: OpsTodoCandidate): number {
  const startA = a.raw.lessonStartAtMs ?? 0;
  const startB = b.raw.lessonStartAtMs ?? 0;
  if (startA !== startB) {
    return startA - startB;
  }
  return a.raw.todoId < b.raw.todoId ? -1 : a.raw.todoId > b.raw.todoId ? 1 : 0;
}

function mergeOneSubRequiredRun(run: OpsTodoCandidate[]): OpsTodoCandidate {
  const first = run[0];
  const last = run[run.length - 1];
  const slots: OpsTodoSlotItemDto[] = [];
  const timeslotIds: string[] = [];
  const ticketIds: string[] = [];
  let minTierRank = first.raw.tierRank;
  let hasUrgent = false;

  for (const candidate of run) {
    if (candidate.raw.tsId) {
      timeslotIds.push(candidate.raw.tsId);
      if (candidate.raw.startTime && candidate.raw.endTime) {
        slots.push({
          tsId: candidate.raw.tsId,
          ticketId: candidate.raw.todoId,
          startTime: candidate.raw.startTime,
          endTime: candidate.raw.endTime,
        });
      }
    }
    ticketIds.push(candidate.raw.todoId);
    if (candidate.raw.tierRank < minTierRank) {
      minTierRank = candidate.raw.tierRank;
    }
    if (candidate.raw.severity === 'urgent') {
      hasUrgent = true;
    }
  }

  return {
    ...first,
    raw: {
      ...first.raw,
      todoId: first.raw.todoId,
      tsId: first.raw.tsId,
      startTime: first.raw.startTime,
      endTime: last.raw.endTime,
      lessonCount: run.length,
      timeslotIds,
      ticketIds,
      ...(slots.length > 0 ? { slots } : {}),
      isGroup: first.raw.isGroup,
      ...(first.raw.className ? { className: first.raw.className } : {}),
      tierRank: minTierRank,
      severity: hasUrgent ? 'urgent' : 'warning',
    },
  };
}

function mergeOneRun(run: OpsTodoCandidate[]): OpsTodoCandidate {
  const first = run[0];
  if (run.length === 1) {
    return first;
  }
  const latestEnd = run.reduce((acc, cur) =>
    parseTimeToMinutes(cur.raw.endTime ?? cur.raw.startTime) >
    parseTimeToMinutes(acc.raw.endTime ?? acc.raw.startTime)
      ? cur
      : acc
  );
  return {
    ...first,
    raw: {
      ...first.raw,
      endTime: latestEnd.raw.endTime ?? first.raw.endTime,
    },
  };
}

function compareToCursor(
  candidate: OpsTodoCandidate,
  cursorTier: number,
  cursorSortTsMs: number,
  cursorItemId: string
): number {
  if (candidate.raw.tierRank !== cursorTier) {
    return candidate.raw.tierRank - cursorTier;
  }
  if (candidate.sortTsMs !== cursorSortTsMs) {
    return candidate.sortTsMs - cursorSortTsMs;
  }
  return candidate.raw.todoId < cursorItemId ? -1 : candidate.raw.todoId > cursorItemId ? 1 : 0;
}
