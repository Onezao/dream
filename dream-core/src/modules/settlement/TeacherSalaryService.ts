/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
  generateShortUuid,
} from '@topeetop/shared-core';
import {
  AttendanceAnomalyMapper,
  type AnomalyType,
} from '../../db/AttendanceAnomalyMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import {
  SalaryAdjustmentMapper,
  type SalaryAdjustmentSummary,
} from '../../db/SalaryAdjustmentMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import {
  type CreateTeacherSalaryItemDbInput,
  TeacherSalaryItemMapper,
} from '../../db/TeacherSalaryItemMapper.js';
import {
  type ListTeacherSalaryReportsFilter,
  TeacherSalaryReportMapper,
} from '../../db/TeacherSalaryReportMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { TransferOrderItemMapper } from '../../db/TransferOrderItemMapper.js';
import type {
  M4NotificationPort,
  NotificationDispatchItem,
  PreparedDispatchHandle,
} from '../notification/notification.types.js';
import { renderNotificationTemplate } from '../notification/templates/index.js';
import type { TimeslotRecord } from '../orders/orders.types.js';
import type { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import {
  type AddSalaryAdjustmentInput,
  AddSalaryAdjustmentSchema,
  type BatchReleaseSalaryInput,
  BatchReleaseSalarySchema,
  type LastRefRatesDto,
  type MarkSalaryPaidInput,
  MarkSalaryPaidSchema,
  type SalaryAdjustmentRecord,
  type SettlementActorContext,
  type TeacherSalaryItemViewDto,
  type TeacherSalaryReportDetailDto,
  type TeacherSalaryReportRecord,
  type TeacherSalaryReportViewDto,
  type UpdateSalaryRatesInput,
  UpdateSalaryRatesSchema,
} from './settlement.types.js';
import { getPreviousIsoWeekBounds } from './settlement.utils.js';

const IRREGULAR_TEACHER_ANOMALY_TYPES: Set<AnomalyType> = new Set([
  'TEACHER_LEAVE',
  'IRREGULAR_DIRECT_SUB',
  'TEACHER_ABSENT',
  'TEACHER_LATE',
  'TEACHER_EARLY_LEAVE',
  'ANOMALY_REFUND_TEACHER',
]);

export interface TeacherSalaryServiceDeps {
  db?: DatabaseService;
  teacherSalaryReportMapper?: TeacherSalaryReportMapper;
  teacherSalaryItemMapper?: TeacherSalaryItemMapper;
  salaryAdjustmentMapper?: SalaryAdjustmentMapper;
  timeslotMapper?: TimeslotMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  transferOrderItemMapper?: TransferOrderItemMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  m4NotificationPort?: M4NotificationPort;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

export interface WeeklySalaryGenerationResult {
  weekStartDate: string;
  weekEndDate: string;
  isoWeekCode: string;
  createdReports: TeacherSalaryReportRecord[];
  skippedTeacherIds: string[];
}

export function computeTrialTotalPoints(params: {
  oneOnOneRegularCount: number;
  sub1v1Count: number;
  groupRegularCount: number;
  subGroupCount: number;
  extraPrepFeeCount: number;
  adj1v1: number;
  adjGroup: number;
  manual1v1RatePoints: number | null;
  manualGroupRatePoints: number | null;
}): { trialTotalPoints: number | null; missingRateWarning: boolean } {
  const net1v1 = params.oneOnOneRegularCount + params.sub1v1Count + params.adj1v1;
  const netGroup = params.groupRegularCount + params.subGroupCount + params.adjGroup;

  const missing1v1 = net1v1 > 0 && params.manual1v1RatePoints === null;
  const missingGroup = netGroup > 0 && params.manualGroupRatePoints === null;
  const hasAnyRate =
    params.manual1v1RatePoints !== null || params.manualGroupRatePoints !== null;

  // Partial trial calculation: each category is priced independently, so a report with
  // only one category entered still yields a useful partial total plus a warning.
  let total = 10 * params.extraPrepFeeCount;
  if (params.manual1v1RatePoints !== null) {
    total += params.manual1v1RatePoints * net1v1;
  }
  if (params.manualGroupRatePoints !== null) {
    total += params.manualGroupRatePoints * netGroup;
  }

  const trialTotalPoints = !hasAnyRate && params.extraPrepFeeCount === 0 ? null : total;

  return { trialTotalPoints, missingRateWarning: missing1v1 || missingGroup };
}

/**
 * M5B Teacher Weekly Salary Settlement Service:
 * - Monday 03:00 weekly report generation (including 0-lesson fallback for irregular anomalies)
 * - 4 pure count metrics (`slot_kind = 'ONE_ON_ONE' | 'GROUP'`)
 * - Tuesday 20:00 auto-release (`DRAFT_REVIEW -> READY_TO_PAY`)
 * - Permanent super-admin exclusive manual rate entry, adjustments, batch release, and mark-paid
 * - Strict DTO physical field stripping for regular admins and teachers
 */
export class TeacherSalaryService {
  private readonly db?: DatabaseService;
  private readonly teacherSalaryReportMapper: TeacherSalaryReportMapper;
  private readonly teacherSalaryItemMapper: TeacherSalaryItemMapper;
  private readonly salaryAdjustmentMapper: SalaryAdjustmentMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly attendanceAnomalyMapper: AttendanceAnomalyMapper;
  private readonly transferOrderItemMapper: TransferOrderItemMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly m4NotificationPort?: M4NotificationPort;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;

  constructor(deps: TeacherSalaryServiceDeps = {}) {
    this.db = deps.db;
    this.teacherSalaryReportMapper =
      deps.teacherSalaryReportMapper ?? new TeacherSalaryReportMapper(deps.db);
    this.teacherSalaryItemMapper =
      deps.teacherSalaryItemMapper ?? new TeacherSalaryItemMapper(deps.db);
    this.salaryAdjustmentMapper =
      deps.salaryAdjustmentMapper ?? new SalaryAdjustmentMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.attendanceAnomalyMapper =
      deps.attendanceAnomalyMapper ?? new AttendanceAnomalyMapper(deps.db);
    this.transferOrderItemMapper =
      deps.transferOrderItemMapper ?? new TransferOrderItemMapper(deps.db);
    this.entityStateLogMapper = deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.m4NotificationPort = deps.m4NotificationPort;
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private assertPermanentSuperAdmin(actor: SettlementActorContext): void {
    if (actor.role !== 'ADMIN' || !actor.isPermanentSuperAdmin) {
      throw new ApiError(
        'Only the permanent primary super administrator can perform this action',
        403,
        'PERMANENT_SUPER_ADMIN_ONLY'
      );
    }
  }

  toReportViewDto(
    report: TeacherSalaryReportRecord,
    actor: SettlementActorContext,
    lastRefRates?: LastRefRatesDto | null
  ): TeacherSalaryReportViewDto {
    const base: TeacherSalaryReportViewDto = {
      id: report.id,
      reportNo: report.reportNo,
      teacherId: report.teacherId,
      isoWeekCode: report.isoWeekCode,
      weekStartDate: report.weekStartDate,
      weekEndDate: report.weekEndDate,
      status: report.status,
      oneOnOneRegularCount: report.oneOnOneRegularCount,
      subCoverCount: report.subCoverCount,
      sub1v1Count: report.sub1v1Count,
      subGroupCount: report.subGroupCount,
      groupRegularCount: report.groupRegularCount,
      extraPrepFeeCount: report.extraPrepFeeCount,
      actualAttendanceTotalCount: report.actualAttendanceTotalCount,
      adjustmentNetCount: report.adjustmentNetCount,
      payoutSettlementTotalCount: report.payoutSettlementTotalCount,
      hasIrregularWarning: report.hasIrregularWarning,
      // Payout proofs are physically readable only by the permanent primary admin.
      proofFileKey:
        actor.role === 'ADMIN' && actor.isPermanentSuperAdmin === true
          ? report.proofFileKey
          : null,
      payoutNote: report.payoutNote,
      paidBy: report.paidBy,
      paidAt: report.paidAt,
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
    };

    if (actor.role === 'ADMIN' && actor.isPermanentSuperAdmin === true) {
      base.warningMessage = report.warningMessage;
      base.manual1v1RatePoints = report.manual1v1RatePoints;
      base.manualGroupRatePoints = report.manualGroupRatePoints;
      base.trialTotalPoints = report.trialTotalPoints;
      if (lastRefRates !== undefined) {
        base.lastRefRates = lastRefRates;
      }
    }

    return base;
  }

  async generateWeeklyReports(referenceDate?: Date): Promise<WeeklySalaryGenerationResult> {
    const { weekStartDate, weekEndDate, isoWeekCode } = getPreviousIsoWeekBounds(referenceDate);
    const createdReports: TeacherSalaryReportRecord[] = [];
    const skippedTeacherIds: string[] = [];
    const notificationPort = this.m4NotificationPort;
    const notificationEnabled = notificationPort?.isReady() === true;
    let preparedNotification: PreparedDispatchHandle | null = null;

    await this.runTx(async (client) => {
      const notificationItems: NotificationDispatchItem[] = [];
      const completedSlots = await this.timeslotMapper.findCompletedForSalaryWeek(
        weekStartDate,
        weekEndDate,
        client
      );

      const slotsByTeacher = new Map<string, TimeslotRecord[]>();
      for (const slot of completedSlots) {
        if (!slot.currentTeacherId) {
          continue;
        }
        const locked = await this.timeslotMapper.lockTimeslotForSettlement(slot.id, client);
        if (!locked || locked.status !== 'COMPLETED' || !locked.currentTeacherId) {
          continue;
        }
        const existingSalaryItem = await this.teacherSalaryItemMapper.findByTimeslotId(
          locked.id,
          client
        );
        if (existingSalaryItem) {
          continue;
        }
        const list = slotsByTeacher.get(locked.currentTeacherId) ?? [];
        list.push(locked);
        slotsByTeacher.set(locked.currentTeacherId, list);
      }

      const weeklyAnomalies = await this.attendanceAnomalyMapper.list(
        {
          recordDomain: 'TEACHER',
          weekStartDate,
          status: 'ACTIVE',
        },
        client
      );

      const irregularTeacherIds = new Set<string>();
      for (const anomaly of weeklyAnomalies) {
        if (
          anomaly.teacherId &&
          IRREGULAR_TEACHER_ANOMALY_TYPES.has(anomaly.anomalyType) &&
          anomaly.isIrregularCounted
        ) {
          irregularTeacherIds.add(anomaly.teacherId);
        }
      }

      const allSlots = Array.from(slotsByTeacher.values()).flat();
      const studentIds = Array.from(
        new Set(allSlots.map((s) => s.studentProfileId).filter((id): id is string => Boolean(id)))
      );
      const classIds = Array.from(
        new Set(allSlots.map((s) => s.classId).filter((id): id is string => Boolean(id)))
      );
      const studentNamesMap =
        studentIds.length > 0
          ? this.entityDisplayCacheService
            ? await this.entityDisplayCacheService
                .getStudentDisplayByIds(studentIds)
                .then((cached) => {
                  const mapped = new Map<string, { englishName: string; nickname: string }>();
                  for (const [id, entry] of cached.entries()) {
                    mapped.set(id, {
                      englishName: entry.canonicalEnglishName,
                      nickname: entry.canonicalEnglishName,
                    });
                  }
                  return mapped;
                })
            : await this.studentProfileMapper.findNamesByIds(studentIds, client)
          : new Map<string, { englishName: string; nickname: string }>();
      const classesMap: Map<string, { name: string }> =
        classIds.length > 0
          ? this.entityDisplayCacheService
            ? await this.entityDisplayCacheService
                .getClassDisplayByIds(classIds)
                .then((cached) => {
                  const mapped = new Map<string, { name: string }>();
                  for (const [id, entry] of cached.entries()) {
                    mapped.set(id, { name: entry.className });
                  }
                  return mapped;
                })
            : await this.classMapper.findByIds(classIds, client)
          : new Map<string, { name: string }>();

      const targetTeacherIds = new Set<string>([
        ...slotsByTeacher.keys(),
        ...irregularTeacherIds,
      ]);

      for (const teacherId of targetTeacherIds) {
        const existingReport = await this.teacherSalaryReportMapper.findByTeacherAndWeek(
          teacherId,
          weekStartDate,
          client
        );
        if (existingReport) {
          skippedTeacherIds.push(teacherId);
          continue;
        }

        const teacherSlots = slotsByTeacher.get(teacherId) ?? [];
        let oneOnOneRegularCount = 0;
        let sub1v1Count = 0;
        let subGroupCount = 0;
        let groupRegularCount = 0;
        let extraPrepFeeCount = 0;
        const itemInputs: Omit<CreateTeacherSalaryItemDbInput, 'salaryReportId'>[] = [];

        for (const ts of teacherSlots) {
          const isSubstitute =
            ts.originalTeacherId !== null &&
            ts.originalTeacherId !== undefined &&
            ts.originalTeacherId !== ts.currentTeacherId;
          const hasExtraPrepFee = ts.extraPrepFeePoints > 0;

          if (hasExtraPrepFee) {
            extraPrepFeeCount += 1;
          }

          if (isSubstitute) {
            if (ts.slotKind === 'ONE_ON_ONE') {
              sub1v1Count += 1;
            } else {
              subGroupCount += 1;
            }
          } else if (ts.slotKind === 'ONE_ON_ONE') {
            oneOnOneRegularCount += 1;
          } else {
            groupRegularCount += 1;
          }

          const studentEnglishName = ts.studentProfileId
            ? (studentNamesMap.get(ts.studentProfileId)?.englishName ?? null)
            : null;
          const className = ts.classId ? (classesMap.get(ts.classId)?.name ?? null) : null;

          itemInputs.push({
            timeslotId: ts.id,
            slotKind: ts.slotKind,
            isSubstitute,
            originalTeacherId: ts.originalTeacherId ?? null,
            hasExtraPrepFee,
            studentEnglishName,
            className,
            lessonDate: ts.lessonDate ?? weekStartDate,
            slotStartAt: ts.slotStartAt ?? '00:00',
            slotEndAt: ts.slotEndAt ?? '00:00',
          });
        }

        const subCoverCount = sub1v1Count + subGroupCount;
        const actualAttendanceTotalCount =
          oneOnOneRegularCount + subCoverCount + groupRegularCount;

        const reportId = generateShortUuid();
        const reportNo = `${teacherId}-${isoWeekCode}`;
        const report = await this.teacherSalaryReportMapper.create(
          {
            id: reportId,
            reportNo,
            teacherId,
            isoWeekCode,
            weekStartDate,
            weekEndDate,
            oneOnOneRegularCount,
            subCoverCount,
            sub1v1Count,
            subGroupCount,
            groupRegularCount,
            extraPrepFeeCount,
            actualAttendanceTotalCount,
            adjustmentNetCount: 0,
            payoutSettlementTotalCount: actualAttendanceTotalCount,
            hasIrregularWarning: irregularTeacherIds.has(teacherId),
          },
          client
        );

        if (itemInputs.length > 0) {
          await this.teacherSalaryItemMapper.bulkInsert(
            itemInputs.map((item) => ({
              ...item,
              salaryReportId: report.id,
            })),
            client
          );
        }

        await this.entityStateLogMapper.append(
          {
            entityType: 'TEACHER_SALARY_REPORT',
            entityId: report.id,
            fromStatus: null,
            toStatus: 'DRAFT_REVIEW',
            actorAccountId: null,
            reason: 'WEEKLY_SALARY_DRAFT_GENERATED',
            contextJson: {
              isoWeekCode,
              actualAttendanceTotalCount,
              hasIrregularWarning: report.hasIrregularWarning,
            },
          },
          client
        );

        createdReports.push(report);

        if (notificationEnabled) {
          const teacherProfile = await this.teacherProfileMapper.findById(teacherId, client);
          if (teacherProfile?.accountId) {
            const zeroLessonFallback =
              actualAttendanceTotalCount === 0 && report.hasIrregularWarning;
            const rendered = renderNotificationTemplate({
              templateKey: zeroLessonFallback
                ? 'M5B_SALARY_DRAFT_ZERO_ANOMALY'
                : 'M5B_SALARY_DRAFT_READY',
              businessView: 'TEACHER',
              isGroupClass: false,
              payload: {
                reportNo: report.reportNo,
                isoWeekCode,
                actualAttendanceTotalCount,
                payoutSettlementTotalCount: report.payoutSettlementTotalCount,
              },
            });
            notificationItems.push({
              recipientAccountId: teacherProfile.accountId,
              businessView: 'TEACHER',
              controlledTag: 'SALARY_RECONCILE',
              cardSurface: 'NEUTRAL',
              titleZh: rendered.titleZh,
              titleEn: rendered.titleEn,
              summaryZh: rendered.summaryZh,
              summaryEn: rendered.summaryEn,
              bodyZh: rendered.bodyZh,
              bodyEn: rendered.bodyEn,
              actionLabelZh: rendered.actionLabelZh,
              actionLabelEn: rendered.actionLabelEn,
              actionTargetRoute: `/finance/salary-reports/${report.id}`,
              targetEntityType: 'TEACHER_SALARY_REPORT',
              targetEntityId: report.id,
              dedupKey: `SALARY_DRAFT_READY:${report.id}:${isoWeekCode}`,
              sendEmail: false,
            });
          }
        }
      }

      if (notificationItems.length > 0 && notificationPort) {
        preparedNotification = await notificationPort.enqueueInTx(client, notificationItems);
      }
    });

    if (preparedNotification && notificationPort) {
      await notificationPort.flushPostCommit(preparedNotification);
    }

    return {
      weekStartDate,
      weekEndDate,
      isoWeekCode,
      createdReports,
      skippedTeacherIds,
    };
  }

  async autoReleaseTuesdayDrafts(weekStartDate?: string): Promise<TeacherSalaryReportRecord[]> {
    return this.runTx(async (client) => {
      const released = await this.teacherSalaryReportMapper.batchReleaseDrafts(
        { weekStartDate },
        client
      );
      for (const report of released) {
        await this.entityStateLogMapper.append(
          {
            entityType: 'TEACHER_SALARY_REPORT',
            entityId: report.id,
            fromStatus: 'DRAFT_REVIEW',
            toStatus: 'READY_TO_PAY',
            actorAccountId: null,
            reason: 'TUESDAY_AUTO_RELEASE',
          },
          client
        );
      }
      return released;
    });
  }

  async listSalaryReports(
    filter: ListTeacherSalaryReportsFilter,
    actor: SettlementActorContext
  ): Promise<TeacherSalaryReportViewDto[]> {
    if (actor.role === 'MONITOR') {
      throw new ApiError('Monitors cannot access teacher salary reports', 403, 'FORBIDDEN');
    }
    if (actor.role === 'TEACHER' && !actor.teacherId) {
      throw new ApiError('Teacher profile context is required', 403, 'FORBIDDEN');
    }

    const effectiveFilter: ListTeacherSalaryReportsFilter =
      actor.role === 'TEACHER' ? { ...filter, teacherId: actor.teacherId } : filter;

    const reports = await this.teacherSalaryReportMapper.list(effectiveFilter);

    if (actor.role === 'ADMIN' && actor.isPermanentSuperAdmin === true && reports.length > 0) {
      const lastRefRateMap = await this.teacherSalaryReportMapper.findLastNonNullRatesForReports(
        reports.map((report) => ({
          key: report.id,
          teacherId: report.teacherId,
          beforeWeekStartDate: report.weekStartDate,
        }))
      );
      return reports.map((report) =>
        this.toReportViewDto(
          report,
          actor,
          lastRefRateMap.get(report.id) ?? { oneOnOne: null, group: null }
        )
      );
    }

    return reports.map((report) => this.toReportViewDto(report, actor));
  }

  async getSalaryReportDetail(
    reportId: string,
    actor: SettlementActorContext
  ): Promise<TeacherSalaryReportDetailDto> {
    if (actor.role === 'MONITOR') {
      throw new ApiError('Monitors cannot access teacher salary reports', 403, 'FORBIDDEN');
    }

    const report = await this.teacherSalaryReportMapper.findById(reportId);
    if (!report) {
      throw new ApiError('Salary report not found', 404, 'SALARY_REPORT_NOT_FOUND');
    }
    if (actor.role === 'TEACHER' && actor.teacherId !== report.teacherId) {
      throw new ApiError('Forbidden', 403, 'FORBIDDEN');
    }

    const [items, adjustments] = await Promise.all([
      this.teacherSalaryItemMapper.listByReportId(report.id),
      this.salaryAdjustmentMapper.listByReportId(report.id),
    ]);

    const substituteTeacherIds = Array.from(
      new Set(
        items
          .filter((item) => item.isSubstitute && item.originalTeacherId)
          .map((item) => item.originalTeacherId as string)
      )
    );

    const [originalTeacherNames, transferMap] = await Promise.all([
      substituteTeacherIds.length > 0
        ? this.entityDisplayCacheService
          ? this.entityDisplayCacheService
              .getTeacherDisplayByIds(substituteTeacherIds)
              .then((cached) => {
                const mapped = new Map<string, string>();
                for (const [id, entry] of cached.entries()) {
                  mapped.set(id, entry.displayName);
                }
                return mapped;
              })
          : this.teacherProfileMapper.findDisplayNamesByIds(substituteTeacherIds)
        : Promise.resolve(new Map<string, string>()),
      actor.role === 'ADMIN'
        ? this.transferOrderItemMapper.findActiveByTimeslotIds(
            items.map((item) => item.timeslotId)
          )
        : Promise.resolve(null),
    ] as const);

    let lastRefRates: LastRefRatesDto | null | undefined;
    if (actor.role === 'ADMIN' && actor.isPermanentSuperAdmin === true) {
      lastRefRates = await this.teacherSalaryReportMapper.findLastNonNullRatesByTeacher(
        report.teacherId,
        report.weekStartDate
      );
    }

    const itemViews: TeacherSalaryItemViewDto[] = items.map((item) => {
      const view: TeacherSalaryItemViewDto = {
        ...item,
        originalTeacherName:
          item.isSubstitute && item.originalTeacherId
            ? (originalTeacherNames.get(item.originalTeacherId) ?? null)
            : null,
      };
      if (transferMap) {
        const binding = transferMap.get(item.timeslotId);
        view.transferOrderNo = binding?.orderNo ?? null;
        view.transferOrderId = binding?.item.transferOrderId ?? null;
        view.transferPointsSnapshot = binding?.item.pointsSnapshot ?? null;
      }
      return view;
    });

    const adjSummary = adjustments.reduce<SalaryAdjustmentSummary>(
      (acc, adj) => {
        if (adj.adjustmentCategory === '1V1') {
          acc.adj1v1 += adj.deltaCount;
        } else {
          acc.adjGroup += adj.deltaCount;
        }
        acc.netCount += adj.deltaCount;
        return acc;
      },
      { adj1v1: 0, adjGroup: 0, netCount: 0 }
    );

    const trialEval = actor.isPermanentSuperAdmin
      ? computeTrialTotalPoints({
          oneOnOneRegularCount: report.oneOnOneRegularCount,
          sub1v1Count: report.sub1v1Count,
          groupRegularCount: report.groupRegularCount,
          subGroupCount: report.subGroupCount,
          extraPrepFeeCount: report.extraPrepFeeCount,
          adj1v1: adjSummary.adj1v1,
          adjGroup: adjSummary.adjGroup,
          manual1v1RatePoints: report.manual1v1RatePoints,
          manualGroupRatePoints: report.manualGroupRatePoints,
        })
      : { trialTotalPoints: null, missingRateWarning: false };

    return {
      report: this.toReportViewDto(report, actor, lastRefRates),
      items: itemViews,
      adjustments,
      missingRateWarning: trialEval.missingRateWarning,
    };
  }

  async updateRates(
    reportId: string,
    input: UpdateSalaryRatesInput,
    actor: SettlementActorContext
  ): Promise<TeacherSalaryReportViewDto> {
    this.assertPermanentSuperAdmin(actor);
    const parsed = UpdateSalaryRatesSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    const updated = await this.runTx(async (client) => {
      const report = await this.teacherSalaryReportMapper.findByIdForUpdate(reportId, client);
      if (!report) {
        throw new ApiError('Salary report not found', 404, 'SALARY_REPORT_NOT_FOUND');
      }
      if (report.status === 'PAID') {
        throw new ApiError(
          'Cannot update rates on a paid salary report',
          409,
          'SETTLEMENT_ALREADY_FROZEN'
        );
      }

      const adjSummary = await this.salaryAdjustmentMapper.sumByReportId(report.id, client);
      const next1v1Rate =
        data.manual1v1RatePoints !== undefined
          ? data.manual1v1RatePoints
          : report.manual1v1RatePoints;
      const nextGroupRate =
        data.manualGroupRatePoints !== undefined
          ? data.manualGroupRatePoints
          : report.manualGroupRatePoints;

      const trialEval = computeTrialTotalPoints({
        oneOnOneRegularCount: report.oneOnOneRegularCount,
        sub1v1Count: report.sub1v1Count,
        groupRegularCount: report.groupRegularCount,
        subGroupCount: report.subGroupCount,
        extraPrepFeeCount: report.extraPrepFeeCount,
        adj1v1: adjSummary.adj1v1,
        adjGroup: adjSummary.adjGroup,
        manual1v1RatePoints: next1v1Rate,
        manualGroupRatePoints: nextGroupRate,
      });

      const next = await this.teacherSalaryReportMapper.updateManualRates(
        report.id,
        {
          manual1v1RatePoints: next1v1Rate,
          manualGroupRatePoints: nextGroupRate,
          trialTotalPoints: trialEval.trialTotalPoints,
        },
        client
      );
      if (!next) {
        throw new ApiError(
          'Salary report state changed concurrently',
          409,
          'SETTLEMENT_ALREADY_FROZEN'
        );
      }
      return next;
    });

    return this.toReportViewDto(updated, actor);
  }

  async addAdjustment(
    reportId: string,
    input: AddSalaryAdjustmentInput,
    actor: SettlementActorContext
  ): Promise<TeacherSalaryReportViewDto> {
    this.assertPermanentSuperAdmin(actor);
    const parsed = AddSalaryAdjustmentSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    const updated = await this.runTx(async (client) => {
      const report = await this.teacherSalaryReportMapper.findByIdForUpdate(reportId, client);
      if (!report) {
        throw new ApiError('Salary report not found', 404, 'SALARY_REPORT_NOT_FOUND');
      }
      if (report.status === 'PAID') {
        throw new ApiError(
          'Cannot add adjustment to a paid salary report',
          409,
          'SETTLEMENT_ALREADY_FROZEN'
        );
      }

      await this.salaryAdjustmentMapper.create(
        {
          salaryReportId: report.id,
          adjustmentCategory: data.adjustmentCategory,
          deltaCount: data.deltaCount,
          reason: data.reason,
          approvalRef: data.approvalRef ?? null,
          createdBy: actor.accountId,
        },
        client
      );

      const adjSummary = await this.salaryAdjustmentMapper.sumByReportId(report.id, client);
      const payoutSettlementTotalCount =
        report.actualAttendanceTotalCount + adjSummary.netCount;

      const trialEval = computeTrialTotalPoints({
        oneOnOneRegularCount: report.oneOnOneRegularCount,
        sub1v1Count: report.sub1v1Count,
        groupRegularCount: report.groupRegularCount,
        subGroupCount: report.subGroupCount,
        extraPrepFeeCount: report.extraPrepFeeCount,
        adj1v1: adjSummary.adj1v1,
        adjGroup: adjSummary.adjGroup,
        manual1v1RatePoints: report.manual1v1RatePoints,
        manualGroupRatePoints: report.manualGroupRatePoints,
      });

      const next = await this.teacherSalaryReportMapper.updateCounts(
        report.id,
        {
          oneOnOneRegularCount: report.oneOnOneRegularCount,
          subCoverCount: report.subCoverCount,
          sub1v1Count: report.sub1v1Count,
          subGroupCount: report.subGroupCount,
          groupRegularCount: report.groupRegularCount,
          extraPrepFeeCount: report.extraPrepFeeCount,
          actualAttendanceTotalCount: report.actualAttendanceTotalCount,
          adjustmentNetCount: adjSummary.netCount,
          payoutSettlementTotalCount,
          trialTotalPoints: trialEval.trialTotalPoints,
        },
        client
      );
      if (!next) {
        throw new ApiError(
          'Salary report state changed concurrently',
          409,
          'SETTLEMENT_ALREADY_FROZEN'
        );
      }
      return next;
    });

    return this.toReportViewDto(updated, actor);
  }

  async batchRelease(
    input: BatchReleaseSalaryInput,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<TeacherSalaryReportViewDto[]> {
    this.assertPermanentSuperAdmin(actor);
    const parsed = BatchReleaseSalarySchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    const released = await this.runTx(async (client) => {
      const rows = await this.teacherSalaryReportMapper.batchReleaseDrafts(
        { reportIds: data.reportIds },
        client
      );
      for (const report of rows) {
        await this.entityStateLogMapper.append(
          {
            entityType: 'TEACHER_SALARY_REPORT',
            entityId: report.id,
            fromStatus: 'DRAFT_REVIEW',
            toStatus: 'READY_TO_PAY',
            actorAccountId: actor.accountId,
            reason: 'MANUAL_BATCH_RELEASE',
            traceId: traceId ?? null,
          },
          client
        );
      }
      return rows;
    });

    return released.map((r) => this.toReportViewDto(r, actor));
  }

  /**
   * Builds the paid-reminder body from pure lesson counts only. Adjustment reasons are
   * stored data and are concatenated verbatim; no rate, points, or trial figures leak in.
   */
  private buildAdjustmentsSummary(
    report: TeacherSalaryReportRecord,
    adjustments: SalaryAdjustmentRecord[]
  ): string | undefined {
    const parts: string[] = [];

    if (report.adjustmentNetCount !== 0) {
      const reasons = adjustments
        .map((adjustment) => adjustment.reason.trim())
        .filter((reason) => reason.length > 0);
      const countText = `${report.adjustmentNetCount > 0 ? '+' : ''}${report.adjustmentNetCount} lessons`;
      parts.push(reasons.length > 0 ? `${countText} (${reasons.join('; ')})` : countText);
    }

    const payoutNote = report.payoutNote?.trim();
    if (payoutNote) {
      parts.push(payoutNote);
    }

    return parts.length > 0 ? parts.join(' · ') : undefined;
  }

  async markPaid(
    reportId: string,
    input: MarkSalaryPaidInput,
    actor: SettlementActorContext,
    traceId?: string
  ): Promise<TeacherSalaryReportViewDto> {
    this.assertPermanentSuperAdmin(actor);
    const parsed = MarkSalaryPaidSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }
    const data = parsed.data;

    let preparedNotification: PreparedDispatchHandle | null = null;

    const paid = await this.runTx(async (client) => {
      const report = await this.teacherSalaryReportMapper.findByIdForUpdate(reportId, client);
      if (!report) {
        throw new ApiError('Salary report not found', 404, 'SALARY_REPORT_NOT_FOUND');
      }
      if (report.status !== 'READY_TO_PAY') {
        throw new ApiError(
          'Only READY_TO_PAY salary reports can be marked paid',
          409,
          'INVALID_SALARY_REPORT_STATE'
        );
      }

      const next = await this.teacherSalaryReportMapper.markPaid(
        report.id,
        {
          proofFileKey: data.proofFileKey ?? null,
          payoutNote: data.payoutNote ?? null,
          warningMessage: data.warningMessage ?? null,
          paidBy: actor.accountId,
        },
        client
      );
      if (!next) {
        throw new ApiError(
          'Salary report state changed concurrently',
          409,
          'INVALID_SALARY_REPORT_STATE'
        );
      }

      await this.entityStateLogMapper.append(
        {
          entityType: 'TEACHER_SALARY_REPORT',
          entityId: report.id,
          fromStatus: 'READY_TO_PAY',
          toStatus: 'PAID',
          actorAccountId: actor.accountId,
          reason: data.payoutNote ?? 'SALARY_MARKED_PAID',
          traceId: traceId ?? null,
        },
        client
      );

      const sendEmail = next.payoutSettlementTotalCount > 0;

      if (this.m4NotificationPort?.isReady()) {
        const adjustments = await this.salaryAdjustmentMapper.listByReportId(report.id, client);
        const adjustmentsSummary = this.buildAdjustmentsSummary(next, adjustments);
        const teacherProfile = await this.teacherProfileMapper.findById(report.teacherId, client);
        if (teacherProfile?.accountId) {
          const paidRendered = renderNotificationTemplate({
            templateKey: 'M5B_SALARY_PAID',
            businessView: 'TEACHER',
            isGroupClass: false,
            payload: {
              reportNo: report.reportNo,
              isoWeekCode: report.isoWeekCode,
              actualAttendanceTotalCount: next.actualAttendanceTotalCount,
              payoutSettlementTotalCount: next.payoutSettlementTotalCount,
              adjustmentsSummary,
            },
          });
          const items: NotificationDispatchItem[] = [
            {
              recipientAccountId: teacherProfile.accountId,
              businessView: 'TEACHER',
              controlledTag: 'SALARY_RECONCILE',
              cardSurface: 'NEUTRAL',
              titleZh: paidRendered.titleZh,
              titleEn: paidRendered.titleEn,
              summaryZh: paidRendered.summaryZh,
              summaryEn: paidRendered.summaryEn,
              bodyZh: paidRendered.bodyZh,
              bodyEn: paidRendered.bodyEn,
              actionLabelZh: paidRendered.actionLabelZh,
              actionLabelEn: paidRendered.actionLabelEn,
              actionTargetRoute: `/finance/salary-reports/${report.id}`,
              targetEntityType: 'TEACHER_SALARY_REPORT',
              targetEntityId: report.id,
              dedupKey: `SALARY_PAID:${report.id}:${report.isoWeekCode}`,
              sendEmail,
              ...(sendEmail
                ? {
                    emailSubjectEn: paidRendered.emailSubjectEn,
                    emailSubjectZh: paidRendered.emailSubjectZh,
                  }
                : {}),
            },
          ];

          const warningMessage = data.warningMessage?.trim();
          if (data.sendWarningNotification === true && warningMessage) {
            const warningRendered = renderNotificationTemplate({
              templateKey: 'M5B_SALARY_PAYOUT_WARNING',
              businessView: 'TEACHER',
              isGroupClass: false,
              payload: {
                reportNo: report.reportNo,
                isoWeekCode: report.isoWeekCode,
                actualAttendanceTotalCount: next.actualAttendanceTotalCount,
                payoutSettlementTotalCount: next.payoutSettlementTotalCount,
                adjustmentsSummary,
                warningMessage,
              },
            });
            items.push({
              recipientAccountId: teacherProfile.accountId,
              businessView: 'TEACHER',
              controlledTag: 'SALARY_RECONCILE',
              cardSurface: 'WARNING_YELLOW',
              titleZh: warningRendered.titleZh,
              titleEn: warningRendered.titleEn,
              summaryZh: warningRendered.summaryZh,
              summaryEn: warningRendered.summaryEn,
              bodyZh: warningRendered.bodyZh,
              bodyEn: warningRendered.bodyEn,
              actionLabelZh: warningRendered.actionLabelZh,
              actionLabelEn: warningRendered.actionLabelEn,
              actionTargetRoute: `/finance/salary-reports/${report.id}`,
              targetEntityType: 'TEACHER_SALARY_REPORT',
              targetEntityId: report.id,
              dedupKey: `SALARY_WARNING:${report.id}:${report.isoWeekCode}`,
              sendEmail: false,
            });
          }

          preparedNotification = await this.m4NotificationPort.enqueueInTx(client, items);
        }
      }

      return next;
    });

    if (preparedNotification && this.m4NotificationPort) {
      await this.m4NotificationPort.flushPostCommit(preparedNotification);
    }

    return this.toReportViewDto(paid, actor);
  }
}
