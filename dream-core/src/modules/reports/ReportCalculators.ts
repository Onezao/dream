/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { ReportMetricFactWriteItem } from '../../db/ReportMetricFactMapper.js';
import type {
  ClassAggregateRow,
  DailySnapshotData,
  FinanceDeductionAggregateRow,
  FinancePurchaseAggregateRow,
  FinanceSalaryAggregateRow,
  FinanceTransferAggregateRow,
  LateChangeAggregateRow,
  LessonAggregateRow,
  RenewalAggregateRow,
  StudentLessonActivityRow,
  TeacherAttendanceAggregateRow,
  TeacherNormalAttendanceRow,
} from '../../db/ReportSourceMapper.js';
import { REPORT_RATIO_CATALOG, type ReportRatioDefinition } from './ReportMetricCatalog.js';
import type { ReportDomain, ReportScopeType } from './reports.types.js';

export type ReportMetricFactInput = ReportMetricFactWriteItem;

export interface TeacherOpenSlotsBand {
  teacherProfileId: string;
  band1: number;
  band2: number;
  band3: number;
  todayOpenSlots?: number;
}

export interface SnapshotDomainFactSlice {
  domain: ReportDomain;
  facts: ReportMetricFactInput[];
}

export interface LessonAggregateBundle {
  lessons: LessonAggregateRow[];
  lateChanges: LateChangeAggregateRow[];
}

export interface StudentAggregateBundle {
  activities: StudentLessonActivityRow[];
  convertedStudentIds: string[];
  renewals: RenewalAggregateRow[];
}

export interface TeacherAggregateBundle {
  anomalies: TeacherAttendanceAggregateRow[];
  normalAttendance: TeacherNormalAttendanceRow[];
  lessonRows?: LessonAggregateRow[];
}

export interface FinanceAggregateBundle {
  purchases: FinancePurchaseAggregateRow[];
  deductions: FinanceDeductionAggregateRow[];
  transfers: FinanceTransferAggregateRow[];
  salaries: FinanceSalaryAggregateRow[];
  lessonRows?: LessonAggregateRow[];
}

const PLATFORM_SCOPE_ID = '';

function parseCount(value: string | number | null | undefined): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) {
    return 0;
  }
  return Math.trunc(num);
}

function toIsoDateValue(value: Date | string): string {
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  return value.toISOString().slice(0, 10);
}

function scopeKey(scopeType: ReportScopeType, scopeId: string, metricKey: string): string {
  return `${scopeType}|${scopeId}|${metricKey}`;
}

function incrementBucket(
  buckets: Map<string, number>,
  scopeType: ReportScopeType,
  scopeId: string,
  metricKey: string,
  delta: number
): void {
  if (delta === 0) {
    return;
  }
  const key = scopeKey(scopeType, scopeId, metricKey);
  buckets.set(key, (buckets.get(key) ?? 0) + delta);
}

function flushNumericBuckets(
  buckets: Map<string, number>,
  asOfAt: Date
): ReportMetricFactInput[] {
  const facts: ReportMetricFactInput[] = [];
  for (const [key, value] of buckets.entries()) {
    const [scopeTypeRaw, scopeId, metricKey] = key.split('|');
    facts.push({
      scopeType: scopeTypeRaw as ReportScopeType,
      scopeId,
      metricKey,
      valueNum: Math.trunc(value),
      valueJson: null,
      asOfAt,
    });
  }
  return facts.sort((a, b) => {
    const left = `${a.scopeType}|${a.scopeId ?? ''}|${a.metricKey}`;
    const right = `${b.scopeType}|${b.scopeId ?? ''}|${b.metricKey}`;
    return left.localeCompare(right);
  });
}

function makeIdListFact(
  scopeType: ReportScopeType,
  scopeId: string,
  metricKey: string,
  ids: Iterable<string>,
  asOfAt: Date
): ReportMetricFactInput {
  const uniqueSorted = Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
  return {
    scopeType,
    scopeId,
    metricKey,
    valueNum: uniqueSorted.length,
    valueJson: uniqueSorted,
    asOfAt,
  };
}

/**
 * Computes a 1-decimal percentage ratio, returning null when denominator is zero or non-finite.
 */
export function computeRatioPercent(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return Math.round((numerator / denominator) * 1000) / 10;
}

/**
 * Computes a ratio from a previous period metric map using the catalog definition.
 */
export function computePreviousRatio(
  previousMetrics: Record<string, number | null>,
  ratioDef: ReportRatioDefinition
): number | null {
  let numerator = 0;
  let denominator = 0;
  for (const key of ratioDef.numeratorKeys) {
    const val = previousMetrics[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      numerator += val;
    }
  }
  for (const key of ratioDef.denominatorKeys) {
    const val = previousMetrics[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      denominator += val;
    }
  }
  return computeRatioPercent(numerator, denominator);
}

/**
 * Computes numeric delta (current - previous), rounded to 1 decimal place.
 */
export function computeNumericDelta(
  current: number | null | undefined,
  previous: number | null | undefined
): number | null {
  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined ||
    !Number.isFinite(current) ||
    !Number.isFinite(previous)
  ) {
    return null;
  }
  return Math.round((current - previous) * 10) / 10;
}

/**
 * Computes all catalog ratios for a domain from raw numerator/denominator metric values.
 */
export function buildRatiosForMetrics(
  domain: ReportDomain,
  metrics: Record<string, number | null>
): Record<string, number | null> {
  const ratios: Record<string, number | null> = {};
  for (const def of REPORT_RATIO_CATALOG) {
    if (def.domain !== domain) {
      continue;
    }
    ratios[def.key] = computePreviousRatio(metrics, def);
  }
  return ratios;
}

/**
 * Converts lesson aggregate rows into LESSON domain metric facts (counts only, no ratios).
 */
export function buildLessonFacts(
  bundle: LessonAggregateBundle,
  asOfAt: Date
): ReportMetricFactInput[] {
  const buckets = new Map<string, number>();

  for (const row of bundle.lessons) {
    const count = parseCount(row.lesson_count);
    if (count === 0) {
      continue;
    }
    const holderId = row.holder_account_id;
    const currentTeacherId = row.current_teacher_id;
    const originalTeacherId = row.original_teacher_id;

    if (row.status === 'COMPLETED') {
      incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'completed_total', count);
      incrementBucket(buckets, 'HOLDER', holderId, 'completed_total', count);
      if (currentTeacherId) {
        incrementBucket(buckets, 'TEACHER_CURRENT', currentTeacherId, 'completed_total', count);
      }

      let kindKey: string | null = null;
      if (row.slot_kind === 'GROUP') {
        kindKey = 'completed_group';
      } else if (row.is_trial_student_lesson) {
        kindKey = 'completed_1v1_trial';
      } else if (row.schedule_kind === 'FIXED') {
        kindKey = 'completed_1v1_fixed';
      } else if (row.schedule_kind === 'TEMP') {
        kindKey = 'completed_1v1_temp';
      }

      if (kindKey) {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, kindKey, count);
        incrementBucket(buckets, 'HOLDER', holderId, kindKey, count);
        if (currentTeacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', currentTeacherId, kindKey, count);
        }
      }

      const isSub =
        Boolean(originalTeacherId) &&
        Boolean(currentTeacherId) &&
        originalTeacherId !== currentTeacherId;
      if (isSub && originalTeacherId) {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'sub_covered_count', count);
        incrementBucket(buckets, 'HOLDER', holderId, 'sub_covered_count', count);
        if (currentTeacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', currentTeacherId, 'sub_covered_count', count);
        }
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'sub_received_count', count);
        incrementBucket(buckets, 'HOLDER', holderId, 'sub_received_count', count);
        incrementBucket(buckets, 'TEACHER_ORIGINAL', originalTeacherId, 'sub_received_count', count);
      }
    } else if (row.status === 'CANCELLED' && row.cancelled_reason === 'ABNORMAL_ROLLBACK') {
      if (row.has_teacher_rollback_anomaly) {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'rollback_teacher_count', count);
        incrementBucket(buckets, 'HOLDER', holderId, 'rollback_teacher_count', count);
        if (currentTeacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', currentTeacherId, 'rollback_teacher_count', count);
        }
      } else {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'rollback_platform_count', count);
      }
    }
  }

  for (const row of bundle.lateChanges) {
    const count = parseCount(row.change_count);
    let key: string;
    if (row.time_window_bucket === 'UNDER_3H') {
      key = 'late_change_under_3h';
    } else if (row.time_window_bucket === 'H3_TO_24H') {
      key = 'late_change_3h_24h';
    } else {
      continue;
    }
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, key, count);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, key, count);
    if (row.original_teacher_id) {
      incrementBucket(buckets, 'TEACHER_ORIGINAL', row.original_teacher_id, key, count);
    }
  }

  return flushNumericBuckets(buckets, asOfAt);
}

/**
 * Converts student activity, conversion, and renewal aggregate rows into STUDENT domain facts.
 */
export function buildStudentFacts(
  bundle: StudentAggregateBundle,
  periodStart: string,
  periodEnd: string,
  asOfAt: Date
): ReportMetricFactInput[] {
  const attendedIds = new Set<string>();
  const newStudentIds = new Set<string>();
  const trialStudentIds = new Set<string>();

  for (const row of bundle.activities) {
    attendedIds.add(row.student_profile_id);
    if (row.first_completed_date) {
      const firstCompletedDate = toIsoDateValue(row.first_completed_date);
      if (firstCompletedDate >= periodStart && firstCompletedDate <= periodEnd) {
        newStudentIds.add(row.student_profile_id);
      }
    }
    if (row.is_trial_lesson) {
      trialStudentIds.add(row.student_profile_id);
    }
  }

  const convertedIds = new Set<string>(bundle.convertedStudentIds);
  const trialConvertedIds = new Set<string>();
  for (const id of trialStudentIds) {
    if (convertedIds.has(id)) {
      trialConvertedIds.add(id);
    }
  }

  const facts: ReportMetricFactInput[] = [
    makeIdListFact('PLATFORM', PLATFORM_SCOPE_ID, 'attended_student_ids', attendedIds, asOfAt),
    makeIdListFact('PLATFORM', PLATFORM_SCOPE_ID, 'new_student_ids', newStudentIds, asOfAt),
    makeIdListFact('PLATFORM', PLATFORM_SCOPE_ID, 'trial_student_ids', trialStudentIds, asOfAt),
    makeIdListFact('PLATFORM', PLATFORM_SCOPE_ID, 'converted_student_ids', convertedIds, asOfAt),
    makeIdListFact('PLATFORM', PLATFORM_SCOPE_ID, 'trial_converted_ids', trialConvertedIds, asOfAt),
  ];

  const buckets = new Map<string, number>();
  for (const row of bundle.renewals) {
    const generated = parseCount(row.renewal_generated_count);
    const paid = parseCount(row.renewal_paid_count);
    const pending = parseCount(row.renewal_pending_count);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'renewal_generated_count', generated);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'renewal_generated_count', generated);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'renewal_paid_count', paid);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'renewal_paid_count', paid);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'renewal_pending_count', pending);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'renewal_pending_count', pending);
  }

  return [...facts, ...flushNumericBuckets(buckets, asOfAt)];
}

/**
 * Converts teacher attendance, anomaly, and optional lesson rows into TEACHER domain facts.
 */
export function buildTeacherFacts(
  bundle: TeacherAggregateBundle,
  asOfAt: Date
): ReportMetricFactInput[] {
  const buckets = new Map<string, number>();
  const teachingTeachers = new Set<string>();

  for (const row of bundle.normalAttendance) {
    const completed = parseCount(row.completed_count);
    const normal = parseCount(row.normal_attendance_count);
    if (completed > 0) {
      teachingTeachers.add(row.current_teacher_id);
    }
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'normal_attendance_count', normal);
    incrementBucket(buckets, 'TEACHER_CURRENT', row.current_teacher_id, 'normal_attendance_count', normal);
  }

  if (bundle.lessonRows) {
    for (const row of bundle.lessonRows) {
      const count = parseCount(row.lesson_count);
      if (count === 0) {
        continue;
      }
      if (row.original_teacher_id && (row.status === 'COMPLETED' || row.status === 'CANCELLED')) {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'original_lessons', count);
        incrementBucket(buckets, 'TEACHER_ORIGINAL', row.original_teacher_id, 'original_lessons', count);
      }
      if (row.status !== 'COMPLETED') {
        continue;
      }
      if (row.current_teacher_id) {
        teachingTeachers.add(row.current_teacher_id);
      }
      const isSub =
        Boolean(row.original_teacher_id) &&
        Boolean(row.current_teacher_id) &&
        row.original_teacher_id !== row.current_teacher_id;

      let salaryKey: string;
      if (isSub) {
        salaryKey = 'salary_sub_cover';
      } else if (row.slot_kind === 'GROUP') {
        salaryKey = 'salary_group_regular';
      } else {
        salaryKey = 'salary_1v1_regular';
      }
      incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, salaryKey, count);
      incrementBucket(buckets, 'HOLDER', row.holder_account_id, salaryKey, count);
      if (row.current_teacher_id) {
        incrementBucket(buckets, 'TEACHER_CURRENT', row.current_teacher_id, salaryKey, count);
      }

      if (parseCount(row.extra_prep_fee_points) > 0) {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'salary_prep_fee_count', count);
        incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'salary_prep_fee_count', count);
        if (row.current_teacher_id) {
          incrementBucket(buckets, 'TEACHER_CURRENT', row.current_teacher_id, 'salary_prep_fee_count', count);
        }
      }
    }
  }

  incrementBucket(
    buckets,
    'PLATFORM',
    PLATFORM_SCOPE_ID,
    'teaching_teacher_count',
    teachingTeachers.size
  );

  for (const row of bundle.anomalies) {
    const count = parseCount(row.anomaly_count);
    if (count === 0) {
      continue;
    }
    const teacherId = row.teacher_id;

    if (row.record_domain === 'TEACHER') {
      if (row.anomaly_type === 'TEACHER_LEAVE') {
        const leaveKey =
          row.time_window_bucket === 'UNDER_3H'
            ? 'leave_under_3h'
            : row.time_window_bucket === 'H3_TO_24H'
              ? 'leave_3h_24h'
              : 'leave_over_24h';
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, leaveKey, count);
        if (teacherId) {
          incrementBucket(buckets, 'TEACHER_ORIGINAL', teacherId, leaveKey, count);
        }
        if (row.is_irregular_counted) {
          incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'leave_irregular_count', count);
          if (teacherId) {
            incrementBucket(buckets, 'TEACHER_ORIGINAL', teacherId, 'leave_irregular_count', count);
          }
        }
      } else if (row.anomaly_type === 'TEACHER_IRREGULAR_DIRECT_SUB') {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'irregular_direct_sub_count', count);
        if (teacherId) {
          incrementBucket(buckets, 'TEACHER_ORIGINAL', teacherId, 'irregular_direct_sub_count', count);
        }
      } else if (row.anomaly_type === 'TEACHER_ABSENT') {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'teacher_absent_count', count);
        if (teacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', teacherId, 'teacher_absent_count', count);
        }
      } else if (row.anomaly_type === 'TEACHER_LATE') {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'teacher_late_count', count);
        if (teacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', teacherId, 'teacher_late_count', count);
        }
      } else if (row.anomaly_type === 'TEACHER_EARLY_LEAVE') {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'teacher_early_leave_count', count);
        if (teacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', teacherId, 'teacher_early_leave_count', count);
        }
      }
    } else if (row.record_domain === 'STUDENT') {
      if (row.anomaly_type === 'STUDENT_UNDER_3H_CHANGE') {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'student_under_3h_change_count', count);
        if (teacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', teacherId, 'student_under_3h_change_count', count);
        }
      } else if (row.anomaly_type === 'STUDENT_SAME_DAY_LEAVE') {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'student_same_day_leave_count', count);
        if (teacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', teacherId, 'student_same_day_leave_count', count);
        }
      } else if (row.anomaly_type === 'STUDENT_ABSENT') {
        incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'student_absent_count', count);
        if (teacherId) {
          incrementBucket(buckets, 'TEACHER_CURRENT', teacherId, 'student_absent_count', count);
        }
      }
    }
  }

  return flushNumericBuckets(buckets, asOfAt);
}

/**
 * Converts class aggregate rows into CLASS domain facts.
 */
export function buildClassFacts(
  rows: ClassAggregateRow[],
  asOfAt: Date
): ReportMetricFactInput[] {
  const buckets = new Map<string, number>();
  const endingCycleIds: string[] = [];
  const poolEmptyIds: string[] = [];
  const subPauseThresholdIds: string[] = [];

  for (const row of rows) {
    const bound = parseCount(row.active_bound_count);
    const capacity = parseCount(row.max_students);
    const completed = parseCount(row.completed_count);
    const unscheduled = parseCount(row.unscheduled_count);

    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'class_completed_count', completed);
    incrementBucket(buckets, 'CLASS', row.class_id, 'class_completed_count', completed);
    if (row.teacher_profile_id) {
      incrementBucket(buckets, 'TEACHER_CURRENT', row.teacher_profile_id, 'class_completed_count', completed);
    }

    if (row.status !== 'ACTIVE') {
      continue;
    }

    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'class_active_count', 1);
    incrementBucket(buckets, 'HOLDER', row.monitor_profile_id, 'class_active_count', 1);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'class_bound_count', bound);
    incrementBucket(buckets, 'CLASS', row.class_id, 'class_bound_count', bound);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'class_capacity', capacity);
    incrementBucket(buckets, 'CLASS', row.class_id, 'class_capacity', capacity);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'class_unscheduled_count', unscheduled);
    incrementBucket(buckets, 'CLASS', row.class_id, 'class_unscheduled_count', unscheduled);

    if (unscheduled === 0) {
      poolEmptyIds.push(row.class_id);
    } else if (unscheduled <= 2) {
      endingCycleIds.push(row.class_id);
    }
    if (bound > 0 && capacity > 0 && bound < Math.ceil(capacity / 2)) {
      subPauseThresholdIds.push(row.class_id);
    }
  }

  return [
    ...flushNumericBuckets(buckets, asOfAt),
    makeIdListFact('PLATFORM', PLATFORM_SCOPE_ID, 'class_ending_cycle_ids', endingCycleIds, asOfAt),
    makeIdListFact('PLATFORM', PLATFORM_SCOPE_ID, 'class_pool_empty_ids', poolEmptyIds, asOfAt),
    makeIdListFact(
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'class_sub_pause_threshold_ids',
      subPauseThresholdIds,
      asOfAt
    ),
  ];
}

/**
 * Converts finance aggregate rows into FINANCE domain facts.
 */
export function buildFinanceFacts(
  bundle: FinanceAggregateBundle,
  asOfAt: Date
): ReportMetricFactInput[] {
  const buckets = new Map<string, number>();

  if (bundle.lessonRows) {
    for (const row of bundle.lessonRows) {
      if (row.status !== 'COMPLETED') {
        continue;
      }
      const pts = parseCount(row.total_points_sum);
      incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'consumed_points', pts);
      incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'consumed_points', pts);
    }
  }

  for (const row of bundle.purchases) {
    const pts = parseCount(row.received_points_sum);
    let metricKey: string;
    if (row.order_kind === 'GROUP') {
      metricKey = 'purchase_points_group';
    } else if (row.is_trial_at_paid) {
      metricKey = 'purchase_points_trial';
    } else if (row.source === 'AUTO_RENEWAL') {
      metricKey = 'purchase_points_auto_renewal';
    } else {
      metricKey = 'purchase_points_manual';
    }
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, metricKey, pts);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, metricKey, pts);
  }

  for (const row of bundle.deductions) {
    const lessons = parseCount(row.deduction_lessons_sum);
    const pts = parseCount(row.deduction_points_sum);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'deduction_lessons', lessons);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'deduction_lessons', lessons);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'deduction_points', pts);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'deduction_points', pts);
  }

  let hasUnsettledTransfer = false;
  for (const row of bundle.transfers) {
    const due = parseCount(row.transfer_due_points_sum);
    const deposited = parseCount(row.transfer_deposited_points_sum);
    if (parseCount(row.unsettled_count) > 0) {
      hasUnsettledTransfer = true;
    }
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'transfer_due_points', due);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'transfer_due_points', due);
    incrementBucket(buckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'transfer_deposited_points', deposited);
    incrementBucket(buckets, 'HOLDER', row.holder_account_id, 'transfer_deposited_points', deposited);
  }

  let hasUnpaidSalary = false;
  let totalSalaryCostPoints = 0;
  let totalCoveredLessons = 0;
  let totalCoveredConsumedPoints = 0;
  for (const row of bundle.salaries) {
    totalSalaryCostPoints += parseCount(row.trial_total_points_sum);
    totalCoveredLessons += parseCount(row.covered_lessons_count);
    const coveredConsumed = parseCount(row.covered_consumed_points_sum);
    totalCoveredConsumedPoints += coveredConsumed;
    if (row.teacher_id && coveredConsumed > 0) {
      incrementBucket(
        buckets,
        'TEACHER_CURRENT',
        row.teacher_id,
        'salary_covered_consumed_points',
        coveredConsumed
      );
    }
    if (parseCount(row.unpaid_report_count) > 0) {
      hasUnpaidSalary = true;
    }
  }

  const facts = flushNumericBuckets(buckets, asOfAt);
  facts.push({
    scopeType: 'PLATFORM',
    scopeId: PLATFORM_SCOPE_ID,
    metricKey: 'salary_cost_points',
    valueNum: totalSalaryCostPoints,
    valueJson: null,
    asOfAt,
  });
  facts.push({
    scopeType: 'PLATFORM',
    scopeId: PLATFORM_SCOPE_ID,
    metricKey: 'salary_covered_lessons',
    valueNum: totalCoveredLessons,
    valueJson: null,
    asOfAt,
  });
  facts.push({
    scopeType: 'PLATFORM',
    scopeId: PLATFORM_SCOPE_ID,
    metricKey: 'salary_covered_consumed_points',
    valueNum: totalCoveredConsumedPoints,
    valueJson: null,
    asOfAt,
  });
  facts.push({
    scopeType: 'PLATFORM',
    scopeId: PLATFORM_SCOPE_ID,
    metricKey: 'settlement_ready',
    valueNum: !hasUnsettledTransfer && !hasUnpaidSalary ? 1 : 0,
    valueJson: null,
    asOfAt,
  });

  return facts;
}

/**
 * Converts daily point-in-time snapshot data into per-domain fact slices.
 */
export function buildSnapshotFacts(
  data: DailySnapshotData,
  asOfAt: Date,
  openSlots?: TeacherOpenSlotsBand[]
): SnapshotDomainFactSlice[] {
  const studentBuckets = new Map<string, number>();
  for (const entry of data.unscheduledPool) {
    incrementBucket(
      studentBuckets,
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'unscheduled_1v1_count',
      entry.unscheduled1v1Count
    );
    incrementBucket(
      studentBuckets,
      'HOLDER',
      entry.holderAccountId,
      'unscheduled_1v1_count',
      entry.unscheduled1v1Count
    );
    incrementBucket(
      studentBuckets,
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'unscheduled_group_count',
      entry.unscheduledGroupCount
    );
    incrementBucket(
      studentBuckets,
      'HOLDER',
      entry.holderAccountId,
      'unscheduled_group_count',
      entry.unscheduledGroupCount
    );
    incrementBucket(
      studentBuckets,
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'unconsumed_lessons',
      entry.unconsumedLessons
    );
    incrementBucket(
      studentBuckets,
      'HOLDER',
      entry.holderAccountId,
      'unconsumed_lessons',
      entry.unconsumedLessons
    );
    incrementBucket(
      studentBuckets,
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'unconsumed_points',
      entry.unconsumedPoints
    );
    incrementBucket(
      studentBuckets,
      'HOLDER',
      entry.holderAccountId,
      'unconsumed_points',
      entry.unconsumedPoints
    );
  }
  for (const hold of data.renewalHoldCounts) {
    incrementBucket(studentBuckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'hold_count', hold.holdCount);
    incrementBucket(studentBuckets, 'HOLDER', hold.holderAccountId, 'hold_count', hold.holdCount);
  }
  const studentFacts: ReportMetricFactInput[] = [
    ...flushNumericBuckets(studentBuckets, asOfAt),
    makeIdListFact(
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'sleeping_student_ids',
      data.sleepingStudentIds,
      asOfAt
    ),
    makeIdListFact(
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'unclaimed_trial_ids',
      data.unclaimedTrialIds,
      asOfAt
    ),
    makeIdListFact(
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'unclaimed_trial_expiring_ids',
      data.unclaimedTrialExpiringIds,
      asOfAt
    ),
  ];

  const teacherBuckets = new Map<string, number>();
  if (openSlots) {
    for (const entry of openSlots) {
      incrementBucket(teacherBuckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'open_slots_band_1', entry.band1);
      incrementBucket(teacherBuckets, 'TEACHER_CURRENT', entry.teacherProfileId, 'open_slots_band_1', entry.band1);
      incrementBucket(teacherBuckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'open_slots_band_2', entry.band2);
      incrementBucket(teacherBuckets, 'TEACHER_CURRENT', entry.teacherProfileId, 'open_slots_band_2', entry.band2);
      incrementBucket(teacherBuckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'open_slots_band_3', entry.band3);
      incrementBucket(teacherBuckets, 'TEACHER_CURRENT', entry.teacherProfileId, 'open_slots_band_3', entry.band3);
      if (entry.todayOpenSlots !== undefined) {
        incrementBucket(
          teacherBuckets,
          'PLATFORM',
          PLATFORM_SCOPE_ID,
          'capacity_open_slots',
          entry.todayOpenSlots
        );
        incrementBucket(
          teacherBuckets,
          'TEACHER_CURRENT',
          entry.teacherProfileId,
          'capacity_open_slots',
          entry.todayOpenSlots
        );
      }
    }
  }
  const teacherFacts = flushNumericBuckets(teacherBuckets, asOfAt);

  const classBuckets = new Map<string, number>();
  const poolEmptyIds: string[] = [];
  for (const cls of data.activeClasses) {
    incrementBucket(classBuckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'class_active_count', 1);
    incrementBucket(classBuckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'class_bound_count', cls.boundCount);
    incrementBucket(classBuckets, 'CLASS', cls.classId, 'class_bound_count', cls.boundCount);
    incrementBucket(classBuckets, 'PLATFORM', PLATFORM_SCOPE_ID, 'class_capacity', cls.maxStudents);
    incrementBucket(classBuckets, 'CLASS', cls.classId, 'class_capacity', cls.maxStudents);
    incrementBucket(
      classBuckets,
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'class_unscheduled_count',
      cls.unscheduledCount
    );
    incrementBucket(classBuckets, 'CLASS', cls.classId, 'class_unscheduled_count', cls.unscheduledCount);
    if (cls.unscheduledCount === 0) {
      poolEmptyIds.push(cls.classId);
    }
  }
  const classFacts: ReportMetricFactInput[] = [
    ...flushNumericBuckets(classBuckets, asOfAt),
    makeIdListFact('PLATFORM', PLATFORM_SCOPE_ID, 'class_pool_empty_ids', poolEmptyIds, asOfAt),
  ];

  const financeBuckets = new Map<string, number>();
  for (const overdue of data.overdueTransferPoints) {
    incrementBucket(
      financeBuckets,
      'PLATFORM',
      PLATFORM_SCOPE_ID,
      'transfer_overdue_points',
      overdue.overduePoints
    );
    incrementBucket(
      financeBuckets,
      'HOLDER',
      overdue.holderAccountId,
      'transfer_overdue_points',
      overdue.overduePoints
    );
  }
  const financeFacts = flushNumericBuckets(financeBuckets, asOfAt);

  return [
    { domain: 'STUDENT', facts: studentFacts },
    { domain: 'TEACHER', facts: teacherFacts },
    { domain: 'CLASS', facts: classFacts },
    { domain: 'FINANCE', facts: financeFacts },
  ];
}
