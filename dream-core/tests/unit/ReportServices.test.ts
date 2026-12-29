/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import { ReportJobStepMapper } from '../../src/db/ReportJobStepMapper.js';
import { ReportMetricFactMapper } from '../../src/db/ReportMetricFactMapper.js';
import { ReportPeriodMapper } from '../../src/db/ReportPeriodMapper.js';
import { ReportSourceMapper } from '../../src/db/ReportSourceMapper.js';
import {
  buildClassFacts,
  buildFinanceFacts,
  buildLessonFacts,
  buildSnapshotFacts,
  buildStudentFacts,
  computeNumericDelta,
  computePreviousRatio,
  computeRatioPercent,
} from '../../src/modules/reports/ReportCalculators.js';
import {
  ReportOrchestrator,
  type ReportContinuationSchedulerPort,
} from '../../src/modules/reports/ReportOrchestrator.js';
import {
  ReportQueryService,
  type ReportActorContext,
} from '../../src/modules/reports/ReportQueryService.js';
import { ReportRollupService } from '../../src/modules/reports/ReportRollupService.js';
import {
  ReportSnapshotService,
  createSqlAvailabilityPort,
} from '../../src/modules/reports/ReportSnapshotService.js';
import type {
  ReportJobStepRecord,
  ReportMetricFactRecord,
  ReportPeriodRecord,
} from '../../src/modules/reports/reports.types.js';

function createMockDb(): DatabaseService {
  const client = {
    query: jest.fn().mockResolvedValue({ rows: [] }),
  } as unknown as PoolClient;
  return {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    executeQuery: jest.fn().mockResolvedValue([]),
    getOne: jest.fn().mockResolvedValue(null),
  } as unknown as DatabaseService;
}

function makePeriodRecord(overrides: Partial<ReportPeriodRecord> = {}): ReportPeriodRecord {
  const now = new Date('2026-12-21T04:00:00Z');
  return {
    id: 'rptper000001',
    periodType: 'WEEK',
    periodKey: '2026-W51',
    periodStart: '2026-12-14',
    periodEnd: '2026-12-20',
    status: 'PUBLISHED',
    publishedRunId: 'run000000001',
    publishedRunStartedAt: now,
    dictVersion: 1,
    asOfOccurrenceAt: now,
    asOfSettlementAt: now,
    asOfSnapshotAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeStep(overrides: Partial<ReportJobStepRecord> = {}): ReportJobStepRecord {
  const now = new Date('2026-12-21T04:00:00Z');
  return {
    id: 'step00000001',
    jobKey: 'REPORTS_DAILY_ROLLUP',
    logicalDate: '2026-12-21',
    runId: 'run000000001',
    runStartedAt: now,
    stepKey: 'GUARD:D_MINUS_1_CLOSED',
    stepOrder: 0,
    status: 'PENDING',
    attempt: 0,
    leaseUntil: null,
    startedAt: null,
    finishedAt: null,
    rowsWritten: null,
    errorCode: null,
    errorMessage: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeFact(overrides: Partial<ReportMetricFactRecord> = {}): ReportMetricFactRecord {
  const now = new Date('2026-12-21T04:00:00Z');
  return {
    id: 'fact00000001',
    periodType: 'WEEK',
    periodKey: '2026-W51',
    runId: 'run000000001',
    domain: 'LESSON',
    scopeType: 'PLATFORM',
    scopeId: '',
    metricKey: 'completed_total',
    valueNum: 10,
    valueJson: null,
    asOfAt: now,
    createdAt: now,
    ...overrides,
  };
}

describe('ReportCalculators', () => {
  it('returns null ratio when denominator is zero or negative', () => {
    expect(computeRatioPercent(5, 0)).toBeNull();
    expect(computeRatioPercent(5, -2)).toBeNull();
    expect(computeRatioPercent(1, 3)).toBe(33.3);
    expect(computeRatioPercent(2, 3)).toBe(66.7);
  });

  it('computes previous ratio and numeric delta cleanly', () => {
    const ratio = computePreviousRatio(
      { sub_covered_count: 3, completed_total: 12 },
      {
        key: 'sub_cover_rate',
        domain: 'LESSON',
        numeratorKeys: ['sub_covered_count'],
        denominatorKeys: ['completed_total'],
        visibleRoles: ['PRIMARY_ADMIN'],
      }
    );
    expect(ratio).toBe(25);
    expect(computeNumericDelta(33.3, 25)).toBe(8.3);
    expect(computeNumericDelta(null, 25)).toBeNull();
  });

  it('handles empty aggregate bundles without throwing', () => {
    const now = new Date('2026-12-21T04:00:00Z');
    expect(buildLessonFacts({ lessons: [], lateChanges: [] }, now)).toEqual([]);
    expect(buildClassFacts([], now).some((f) => f.metricKey === 'class_pool_empty_ids')).toBe(true);
    const studentFacts = buildStudentFacts(
      { activities: [], convertedStudentIds: [], renewals: [] },
      '2026-12-14',
      '2026-12-20',
      now
    );
    expect(studentFacts.find((f) => f.metricKey === 'attended_student_ids')?.valueNum).toBe(0);
    const financeFacts = buildFinanceFacts(
      { purchases: [], deductions: [], transfers: [], salaries: [] },
      now
    );
    expect(financeFacts.find((f) => f.metricKey === 'settlement_ready')?.valueNum).toBe(1);
    expect(financeFacts.find((f) => f.metricKey === 'salary_covered_consumed_points')?.valueNum).toBe(0);
  });

  it('drops late_change_over_24h and emits renewal_pending_count, capacity_open_slots, and salary_covered_consumed_points', () => {
    const now = new Date('2026-12-21T04:00:00Z');
    const lessonFacts = buildLessonFacts(
      {
        lessons: [],
        lateChanges: [
          {
            holder_account_id: 'mon000000001',
            original_teacher_id: 'tch000000001',
            time_window_bucket: 'UNDER_3H',
            change_count: '2',
          },
          {
            holder_account_id: 'mon000000001',
            original_teacher_id: 'tch000000001',
            time_window_bucket: 'OVER_24H',
            change_count: '5',
          },
        ],
      },
      now
    );
    expect(lessonFacts.some((f) => f.metricKey === 'late_change_over_24h')).toBe(false);
    expect(
      lessonFacts.find((f) => f.scopeType === 'PLATFORM' && f.metricKey === 'late_change_under_3h')?.valueNum
    ).toBe(2);

    const studentFacts = buildStudentFacts(
      {
        activities: [
          {
            student_profile_id: 'stu000000001',
            is_trial_lesson: false,
            first_completed_date: null,
            claimed_at: null,
          },
        ],
        convertedStudentIds: [],
        renewals: [
          {
            holder_account_id: 'mon000000001',
            renewal_generated_count: '4',
            renewal_paid_count: '2',
            renewal_pending_count: '1',
          },
        ],
      },
      '2026-12-14',
      '2026-12-20',
      now
    );
    expect(studentFacts.find((f) => f.metricKey === 'attended_student_ids')?.valueNum).toBe(1);
    expect(studentFacts.find((f) => f.metricKey === 'new_student_ids')?.valueNum).toBe(0);
    expect(
      studentFacts.find((f) => f.scopeType === 'PLATFORM' && f.metricKey === 'renewal_pending_count')?.valueNum
    ).toBe(1);

    const snapSlices = buildSnapshotFacts(
      {
        unscheduledPool: [],
        renewalHoldCounts: [],
        sleepingStudentIds: [],
        unclaimedTrialIds: ['stu_t1'],
        unclaimedTrialExpiringIds: ['stu_t1'],
        overdueTransferPoints: [],
        activeClasses: [],
      },
      now,
      [{ teacherProfileId: 'tch000000001', band1: 1, band2: 2, band3: 3, todayOpenSlots: 4 }]
    );
    const studentSnapFacts = snapSlices.find((s) => s.domain === 'STUDENT')?.facts ?? [];
    expect(
      studentSnapFacts.find(
        (f) => f.scopeType === 'PLATFORM' && f.metricKey === 'unclaimed_trial_expiring_ids'
      )?.valueJson
    ).toEqual(['stu_t1']);
    const teacherSnapFacts = snapSlices.find((s) => s.domain === 'TEACHER')?.facts ?? [];
    expect(
      teacherSnapFacts.find((f) => f.scopeType === 'PLATFORM' && f.metricKey === 'capacity_open_slots')?.valueNum
    ).toBe(4);
    expect(
      teacherSnapFacts.find((f) => f.scopeType === 'TEACHER_CURRENT' && f.metricKey === 'capacity_open_slots')?.valueNum
    ).toBe(4);

    const financeFacts = buildFinanceFacts(
      {
        purchases: [],
        deductions: [],
        transfers: [],
        salaries: [
          {
            teacher_id: 'tch000000001',
            trial_total_points_sum: '300',
            covered_lessons_count: '5',
            covered_consumed_points_sum: '500',
            unpaid_report_count: '0',
            report_count: '1',
          },
        ],
      },
      now
    );
    expect(
      financeFacts.find((f) => f.scopeType === 'PLATFORM' && f.metricKey === 'salary_covered_consumed_points')?.valueNum
    ).toBe(500);
    expect(
      financeFacts.find((f) => f.scopeType === 'TEACHER_CURRENT' && f.metricKey === 'salary_covered_consumed_points')?.valueNum
    ).toBe(500);
  });

  it('adapts findTeacherOpenSlotsForSnapshot via createSqlAvailabilityPort', async () => {
    const mockSource = {
      findTeacherOpenSlotsForSnapshot: jest.fn().mockResolvedValue([
        { teacherProfileId: 'tch000000001', band1: 2, band2: 1, band3: 3, todayOpenSlots: 2 },
      ]),
    } as unknown as ReportSourceMapper;
    const port = createSqlAvailabilityPort(mockSource);
    const rows = await port.computeOpenSlotsBands('2026-12-21');
    expect(rows).toHaveLength(1);
    expect(rows[0].todayOpenSlots).toBe(2);
    expect(mockSource.findTeacherOpenSlotsForSnapshot).toHaveBeenCalledWith('2026-12-21');
  });
});

describe('ReportOrchestrator', () => {
  function buildMocks() {
    const sourceMapper = {
      checkTablesReady: jest.fn().mockResolvedValue(true),
      findUnsettledPeriodBounds: jest.fn().mockResolvedValue([]),
      hasPendingScheduledLessonsForDate: jest.fn().mockResolvedValue(false),
      setStatementTimeouts: jest.fn().mockResolvedValue(undefined),
    } as unknown as ReportSourceMapper;

    const periodMapper = {
      findByKey: jest.fn().mockResolvedValue(makePeriodRecord({ periodType: 'SNAPSHOT', periodKey: '2026-12-21' })),
      upsertPending: jest.fn().mockResolvedValue(makePeriodRecord({ status: 'PENDING' })),
      publishRunMonotonic: jest.fn().mockResolvedValue(makePeriodRecord()),
    } as unknown as ReportPeriodMapper;

    const factMapper = {
      replaceDomainFacts: jest.fn().mockResolvedValue(5),
      deleteUnpublishedByRun: jest.fn().mockResolvedValue(2),
      deleteOrphanFactsOlderThan: jest.fn().mockResolvedValue(3),
    } as unknown as ReportMetricFactMapper;

    const jobStepMapper = {
      skipSupersededRuns: jest.fn().mockResolvedValue(0),
      registerStepsIdempotent: jest.fn().mockResolvedValue(1),
      acquireLease: jest.fn().mockResolvedValue(true),
      renewLease: jest.fn().mockResolvedValue(1),
      findLatestRunForJobDate: jest.fn().mockResolvedValue({
        runId: 'run000000001',
        runStartedAt: new Date('2026-12-21T04:00:00Z'),
        steps: [
          makeStep({ id: 's0', stepKey: 'GUARD:D_MINUS_1_CLOSED', stepOrder: 0 }),
          makeStep({ id: 's1', stepKey: 'DAY:2026-12-20:LESSON', stepOrder: 1 }),
          makeStep({ id: 's2', stepKey: 'DAY:2026-12-20:STUDENT', stepOrder: 2 }),
          makeStep({ id: 's3', stepKey: 'DAY:2026-12-20:TEACHER', stepOrder: 3 }),
          makeStep({ id: 's4', stepKey: 'DAY:2026-12-20:CLASS', stepOrder: 4 }),
          makeStep({ id: 's5', stepKey: 'DAY:2026-12-20:FINANCE', stepOrder: 5 }),
          makeStep({ id: 's6', stepKey: 'WEEK:2026-W51:LESSON', stepOrder: 6 }),
          makeStep({ id: 's7', stepKey: 'WEEK:2026-W51:STUDENT', stepOrder: 7 }),
          makeStep({ id: 's8', stepKey: 'WEEK:2026-W51:TEACHER', stepOrder: 8 }),
          makeStep({ id: 's9', stepKey: 'WEEK:2026-W51:CLASS', stepOrder: 9 }),
          makeStep({ id: 's10', stepKey: 'WEEK:2026-W51:FINANCE', stepOrder: 10 }),
          makeStep({ id: 's11', stepKey: 'CYCLE:C0:LESSON', stepOrder: 11 }),
          makeStep({ id: 's12', stepKey: 'CYCLE:C0:STUDENT', stepOrder: 12 }),
          makeStep({ id: 's13', stepKey: 'CYCLE:C0:TEACHER', stepOrder: 13 }),
          makeStep({ id: 's14', stepKey: 'CYCLE:C0:CLASS', stepOrder: 14 }),
          makeStep({ id: 's15', stepKey: 'CYCLE:C0:FINANCE', stepOrder: 15 }),
        ],
      }),
      markStepRunning: jest.fn().mockResolvedValue(makeStep({ status: 'RUNNING' })),
      markStepDone: jest.fn().mockResolvedValue(makeStep({ status: 'DONE' })),
      markStepFailed: jest.fn().mockResolvedValue(makeStep({ status: 'FAILED' })),
      markStepDeferred: jest.fn().mockResolvedValue(makeStep({ status: 'DEFERRED' })),
    } as unknown as ReportJobStepMapper;

    const rollupService = {
      recomputeDomainStep: jest.fn().mockResolvedValue({ rowsWritten: 4, attachedSnapshotKey: null }),
      publishPeriodIfComplete: jest.fn().mockResolvedValue(true),
    } as unknown as ReportRollupService;

    const snapshotService = {
      runDailySnapshot: jest.fn().mockResolvedValue({
        periodKey: '2026-12-21',
        runId: 'run000000001',
        rowsWritten: 8,
        asOfSnapshotAt: new Date('2026-12-21T00:02:00Z'),
      }),
    } as unknown as ReportSnapshotService;

    const scheduler: ReportContinuationSchedulerPort = {
      enqueueContinuation: jest.fn().mockResolvedValue(undefined),
    };

    const orchestrator = new ReportOrchestrator(
      sourceMapper,
      periodMapper,
      factMapper,
      jobStepMapper,
      rollupService,
      snapshotService,
      scheduler
    );

    return {
      orchestrator,
      sourceMapper,
      periodMapper,
      factMapper,
      jobStepMapper,
      rollupService,
      snapshotService,
      scheduler,
    };
  }

  it('returns NOT_READY with zero writes when report tables are missing', async () => {
    const { orchestrator, sourceMapper, jobStepMapper } = buildMocks();
    (sourceMapper.checkTablesReady as jest.Mock).mockResolvedValueOnce(false);

    const res = await orchestrator.run({
      logicalDate: '2026-12-21',
      anchorMonday: '2026-11-30',
      windowDays: 1,
    });

    expect(res.status).toBe('NOT_READY');
    expect(jobStepMapper.registerStepsIdempotent).not.toHaveBeenCalled();
  });

  it('returns SKIPPED_LEASE when another worker holds the lease', async () => {
    const { orchestrator, jobStepMapper, rollupService } = buildMocks();
    (jobStepMapper.acquireLease as jest.Mock).mockResolvedValueOnce(false);

    const res = await orchestrator.run({
      logicalDate: '2026-12-21',
      anchorMonday: '2026-11-30',
      windowDays: 1,
    });

    expect(res.status).toBe('SKIPPED_LEASE');
    expect(rollupService.recomputeDomainStep).not.toHaveBeenCalled();
  });

  it('returns DEFERRED and schedules continuation when D-1 lessons are pending', async () => {
    const { orchestrator, sourceMapper, jobStepMapper, scheduler } = buildMocks();
    (sourceMapper.hasPendingScheduledLessonsForDate as jest.Mock).mockResolvedValueOnce(true);

    const res = await orchestrator.run({
      logicalDate: '2026-12-21',
      anchorMonday: '2026-11-30',
      windowDays: 1,
    });

    expect(res.status).toBe('DEFERRED');
    expect(jobStepMapper.markStepDeferred).toHaveBeenCalledTimes(1);
    expect(scheduler.enqueueContinuation).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'PRECONDITION_DEFERRED',
        delaySeconds: 600,
      })
    );
  });

  it('returns EXHAUSTED when continuation attempt exceeds maxContinuations', async () => {
    const { orchestrator, jobStepMapper } = buildMocks();

    const res = await orchestrator.run({
      logicalDate: '2026-12-21',
      anchorMonday: '2026-11-30',
      continuationAttempt: 7,
      maxContinuations: 6,
      windowDays: 1,
    });

    expect(res.status).toBe('EXHAUSTED');
    expect(jobStepMapper.registerStepsIdempotent).not.toHaveBeenCalled();
  });

  it('pauses on soft budget and dispatches continuation', async () => {
    const { orchestrator, scheduler } = buildMocks();
    let tick = 0;
    const now = () => new Date(1000 + tick++ * 1000);

    const res = await orchestrator.run({
      logicalDate: '2026-12-21',
      anchorMonday: '2026-11-30',
      windowDays: 1,
      softBudgetMs: 1,
      now,
    });

    expect(res.status).toBe('CONTINUED');
    expect(scheduler.enqueueContinuation).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'SOFT_BUDGET_REACHED',
        delaySeconds: 120,
      })
    );
  });

  it('completes run, publishes periods monotonically, and cleans up orphan facts', async () => {
    const { orchestrator, rollupService, factMapper } = buildMocks();

    const res = await orchestrator.run({
      logicalDate: '2026-12-21',
      anchorMonday: '2026-11-30',
      windowDays: 1,
    });

    expect(res.status).toBe('COMPLETED');
    expect(res.stepsDone).toBe(15);
    expect(res.rowsWritten).toBe(60);
    expect(rollupService.publishPeriodIfComplete).toHaveBeenCalledTimes(3);
    expect(factMapper.deleteOrphanFactsOlderThan).toHaveBeenCalledTimes(1);
    expect(res.periodsPublished.length).toBe(3);
  });

  it('degrades gracefully with warning when continuation scheduler throws', async () => {
    const { orchestrator, sourceMapper, scheduler } = buildMocks();
    (sourceMapper.hasPendingScheduledLessonsForDate as jest.Mock).mockResolvedValueOnce(true);
    (scheduler.enqueueContinuation as jest.Mock).mockRejectedValueOnce(new Error('queue down'));
    const onWarning = jest.fn();

    const res = await orchestrator.run({
      logicalDate: '2026-12-21',
      anchorMonday: '2026-11-30',
      windowDays: 1,
      onWarning,
    });

    expect(res.status).toBe('DEFERRED');
    expect(onWarning).toHaveBeenCalledWith(
      'Failed to schedule deferred report continuation',
      expect.objectContaining({ error: 'queue down' })
    );
  });

  it('skips negative cycle keys when unsettledStarts fall before anchorMonday', async () => {
    const { orchestrator, sourceMapper, jobStepMapper } = buildMocks();
    (sourceMapper.findUnsettledPeriodBounds as jest.Mock).mockResolvedValueOnce(['2026-11-23']);

    const res = await orchestrator.run({
      logicalDate: '2026-12-21',
      anchorMonday: '2026-11-30',
      windowDays: 1,
    });

    expect(res.status).toBe('COMPLETED');
    const registeredSteps = (jobStepMapper.registerStepsIdempotent as jest.Mock).mock
      .calls[0][0] as Array<{ stepKey: string }>;
    const stepKeys = registeredSteps.map((s) => s.stepKey);
    expect(stepKeys.some((k) => k.startsWith('CYCLE:C-1:'))).toBe(false);
    expect(stepKeys.some((k) => k.startsWith('WEEK:2026-W48:'))).toBe(true);
    expect(stepKeys.some((k) => k.startsWith('CYCLE:C0:'))).toBe(true);
  });
});

describe('ReportRollupService capacity_open_slots gating', () => {
  it('omits capacity_open_slots when period ends before capacityEnabledFrom', async () => {
    const sourceMapper = {
      setStatementTimeouts: jest.fn().mockResolvedValue(undefined),
      findTeacherAttendanceAggregates: jest.fn().mockResolvedValue({ anomalies: [], normalAttendance: [] }),
      findLessonAggregates: jest.fn().mockResolvedValue({ lessons: [], lateChanges: [] }),
    } as unknown as ReportSourceMapper;
    const periodMapper = {
      upsertPending: jest.fn().mockResolvedValue(makePeriodRecord({ status: 'PENDING' })),
      findByKey: jest.fn().mockResolvedValue(null),
    } as unknown as ReportPeriodMapper;
    const factMapper = {
      replaceDomainFacts: jest.fn().mockResolvedValue(0),
      findPublishedFactsByPeriod: jest.fn().mockResolvedValue([]),
    } as unknown as ReportMetricFactMapper;

    const service = new ReportRollupService(sourceMapper, periodMapper, factMapper);
    await service.recomputeDomainStep({
      period: {
        periodType: 'WEEK',
        periodKey: '2026-W50',
        periodStart: '2026-12-07',
        periodEnd: '2026-12-13',
        label: '2026-W50',
      },
      domain: 'TEACHER',
      runId: 'run000000001',
      asOfAt: new Date('2026-12-21T04:00:00Z'),
      capacityEnabledFrom: '2026-12-15',
    });

    expect(periodMapper.findByKey).not.toHaveBeenCalled();
  });

  it('sums capacity_open_slots across published snapshots from max(periodStart, enabledFrom) to periodEnd', async () => {
    const sourceMapper = {
      setStatementTimeouts: jest.fn().mockResolvedValue(undefined),
      findTeacherAttendanceAggregates: jest.fn().mockResolvedValue({ anomalies: [], normalAttendance: [] }),
      findLessonAggregates: jest.fn().mockResolvedValue({ lessons: [], lateChanges: [] }),
    } as unknown as ReportSourceMapper;
    const periodMapper = {
      upsertPending: jest.fn().mockResolvedValue(makePeriodRecord({ status: 'PENDING' })),
      findByKey: jest.fn().mockImplementation(async (_t: string, key: string) =>
        makePeriodRecord({ periodType: 'SNAPSHOT', periodKey: key, publishedRunId: `run_${key}` })
      ),
    } as unknown as ReportPeriodMapper;
    const factMapper = {
      replaceDomainFacts: jest.fn().mockResolvedValue(1),
      findPublishedFactsByPeriod: jest.fn().mockResolvedValue([
        makeFact({
          domain: 'TEACHER',
          scopeType: 'PLATFORM',
          scopeId: '',
          metricKey: 'capacity_open_slots',
          valueNum: 10,
        }),
      ]),
    } as unknown as ReportMetricFactMapper;

    const service = new ReportRollupService(sourceMapper, periodMapper, factMapper);
    await service.recomputeDomainStep({
      period: {
        periodType: 'WEEK',
        periodKey: '2026-W51',
        periodStart: '2026-12-14',
        periodEnd: '2026-12-16',
        label: '2026-W51',
      },
      domain: 'TEACHER',
      runId: 'run000000001',
      asOfAt: new Date('2026-12-21T04:00:00Z'),
      capacityEnabledFrom: '2026-12-15',
    });

    const replaceCall = (factMapper.replaceDomainFacts as jest.Mock).mock.calls[0][0] as {
      facts: Array<{ metricKey: string; valueNum: number }>;
    };
    const capFact = replaceCall.facts.find((f) => f.metricKey === 'capacity_open_slots');
    expect(capFact?.valueNum).toBe(20); // 2026-12-15 + 2026-12-16 (skipped 12-14)
  });
});

describe('ReportQueryService', () => {
  const fixedNow = () => new Date('2026-12-21T04:00:00Z');

  function buildQueryService(facts: ReportMetricFactRecord[] = [], periodOverride?: ReportPeriodRecord | null) {
    const sourceMapper = {
      checkTablesReady: jest.fn().mockResolvedValue(true),
    } as unknown as ReportSourceMapper;

    const periodMapper = {
      findByKey: jest.fn().mockImplementation(async (type: string, key: string) => {
        if (periodOverride !== undefined && type === 'WEEK' && key === '2026-W51') {
          return periodOverride;
        }
        if (type === 'WEEK' && key === '2026-W51') {
          return makePeriodRecord();
        }
        return null;
      }),
      listByType: jest.fn().mockResolvedValue([makePeriodRecord()]),
    } as unknown as ReportPeriodMapper;

    const factMapper = {
      findPublishedFactsByPeriod: jest.fn().mockResolvedValue(facts),
    } as unknown as ReportMetricFactMapper;

    const service = new ReportQueryService(sourceMapper, periodMapper, factMapper, undefined, {
      anchorMonday: '2026-11-30',
      now: fixedNow,
    });

    return { service, sourceMapper, periodMapper, factMapper };
  }

  it('rejects non-admin passing monitorId with 403 REPORT_SCOPE_FORBIDDEN', async () => {
    const { service } = buildQueryService();
    const monitorActor: ReportActorContext = { role: 'MONITOR', accountId: 'mon000000001' };

    await expect(
      service.getReport(
        {
          period: 'weekly',
          week: '2026-W51',
          monitorId: 'mon000000002',
          listOffset: 0,
          listLimit: 20,
        },
        monitorActor
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'REPORT_SCOPE_FORBIDDEN' });
  });

  it('rejects out-of-range and future periods with 400 REPORT_PERIOD_OUT_OF_RANGE', async () => {
    const { service } = buildQueryService();
    const admin: ReportActorContext = { role: 'PRIMARY_ADMIN', accountId: 'adm000000001' };

    await expect(
      service.getReport(
        { period: 'weekly', week: '2025-W40', listOffset: 0, listLimit: 20 },
        admin
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'REPORT_PERIOD_OUT_OF_RANGE' });

    await expect(
      service.getReport(
        { period: 'daily', date: '2026-12-25', listOffset: 0, listLimit: 20 },
        admin
      )
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'REPORT_PERIOD_OUT_OF_RANGE' });
  });

  it('exposes same-basis reference_margin_points only to PRIMARY_ADMIN and strips it for ADMIN', async () => {
    const facts = [
      makeFact({ domain: 'LESSON', metricKey: 'completed_total', valueNum: 20 }),
      makeFact({ domain: 'FINANCE', metricKey: 'consumed_points', valueNum: 1000 }),
      makeFact({ domain: 'FINANCE', metricKey: 'salary_cost_points', valueNum: 600 }),
      makeFact({ domain: 'FINANCE', metricKey: 'salary_covered_lessons', valueNum: 18 }),
      makeFact({ domain: 'FINANCE', metricKey: 'salary_covered_consumed_points', valueNum: 850 }),
      makeFact({ domain: 'FINANCE', metricKey: 'settlement_ready', valueNum: 1 }),
    ];
    const { service } = buildQueryService(facts);

    const primaryRes = await service.getReport(
      { period: 'weekly', week: '2026-W51', listOffset: 0, listLimit: 20 },
      { role: 'PRIMARY_ADMIN', accountId: 'adm000000001' }
    );
    expect(primaryRes.sections.finance?.metrics.salary_cost_points).toBe(600);
    expect(primaryRes.sections.finance?.metrics.salary_covered_consumed_points).toBe(850);
    expect(primaryRes.sections.finance?.metrics.reference_margin_points).toBe(250);
    expect(primaryRes.sections.finance?.metrics.salary_coverage_ratio).toBe(90);

    const adminRes = await service.getReport(
      { period: 'weekly', week: '2026-W51', listOffset: 0, listLimit: 20 },
      { role: 'ADMIN', accountId: 'adm000000002' }
    );
    expect(adminRes.sections.finance?.metrics.salary_cost_points).toBeUndefined();
    expect(adminRes.sections.finance?.metrics.salary_covered_consumed_points).toBeUndefined();
    expect(adminRes.sections.finance?.metrics.reference_margin_points).toBeUndefined();
    expect(adminRes.sections.finance?.metrics.salary_coverage_ratio).toBeUndefined();
  });

  it('assembles admin-only monitorComparison with platform custody grouping and hides trial_conversion_rate on WEEK', async () => {
    const facts: ReportMetricFactRecord[] = [
      makeFact({
        domain: 'STUDENT',
        scopeType: 'PLATFORM',
        scopeId: '',
        metricKey: 'trial_student_ids',
        valueNum: 2,
        valueJson: ['stu000000001', 'stu000000002'],
      }),
      makeFact({
        domain: 'STUDENT',
        scopeType: 'PLATFORM',
        scopeId: '',
        metricKey: 'trial_converted_ids',
        valueNum: 1,
        valueJson: ['stu000000001'],
      }),
      makeFact({
        domain: 'LESSON',
        scopeType: 'HOLDER',
        scopeId: 'mon000000001',
        metricKey: 'completed_total',
        valueNum: 12,
      }),
      makeFact({
        domain: 'FINANCE',
        scopeType: 'HOLDER',
        scopeId: 'mon000000001',
        metricKey: 'consumed_points',
        valueNum: 300,
      }),
      makeFact({
        domain: 'LESSON',
        scopeType: 'HOLDER',
        scopeId: 'adm000000001',
        metricKey: 'completed_total',
        valueNum: 5,
      }),
      makeFact({
        domain: 'FINANCE',
        scopeType: 'HOLDER',
        scopeId: 'adm000000001',
        metricKey: 'consumed_points',
        valueNum: 150,
      }),
    ];

    const sourceMapper = {
      checkTablesReady: jest.fn().mockResolvedValue(true),
    } as unknown as ReportSourceMapper;
    const periodMapper = {
      findByKey: jest.fn().mockResolvedValue(makePeriodRecord()),
      listByType: jest.fn().mockResolvedValue([makePeriodRecord()]),
    } as unknown as ReportPeriodMapper;
    const factMapper = {
      findPublishedFactsByPeriod: jest.fn().mockResolvedValue(facts),
    } as unknown as ReportMetricFactMapper;
    const displayPort = {
      resolveStudentNames: jest.fn().mockResolvedValue(new Map()),
      resolveTeacherNames: jest.fn().mockResolvedValue(new Map()),
      resolveClassNames: jest.fn().mockResolvedValue(new Map()),
      resolveMonitorDisplayByAccountIds: jest.fn().mockResolvedValue(
        new Map([['mon000000001', { displayName: 'Alice Monitor', isMonitor: true }]])
      ),
    };

    const service = new ReportQueryService(sourceMapper, periodMapper, factMapper, displayPort, {
      anchorMonday: '2026-11-30',
      now: fixedNow,
    });

    const adminRes = await service.getReport(
      { period: 'weekly', week: '2026-W51', listOffset: 0, listLimit: 20 },
      { role: 'ADMIN', accountId: 'adm000000002' }
    );
    expect(adminRes.sections.student?.metrics.trial_converted_ids).toBeUndefined();
    expect(adminRes.sections.student?.ratios?.trial_conversion_rate).toBeUndefined();
    expect(adminRes.sections.finance?.monitorComparison).toEqual([
      {
        holderAccountId: 'mon000000001',
        displayName: 'Alice Monitor',
        isPlatformCustody: false,
        completedTotal: 12,
        consumedPoints: 300,
        transferDuePoints: 0,
        transferDepositedPoints: 0,
        transferOverduePoints: 0,
        rollbackCount: 0,
        lateChangeCount: 0,
      },
      {
        holderAccountId: '__PLATFORM__',
        displayName: 'PLATFORM_CUSTODY',
        isPlatformCustody: true,
        completedTotal: 5,
        consumedPoints: 150,
        transferDuePoints: 0,
        transferDepositedPoints: 0,
        transferOverduePoints: 0,
        rollbackCount: 0,
        lateChangeCount: 0,
      },
    ]);

    const monitorRes = await service.getReport(
      { period: 'weekly', week: '2026-W51', listOffset: 0, listLimit: 20 },
      { role: 'MONITOR', accountId: 'mon000000001' }
    );
    expect(monitorRes.sections.finance?.monitorComparison).toBeUndefined();
  });

  it('strips all finance/points metrics and student ID lists for TEACHER role', async () => {
    const facts = [
      makeFact({
        domain: 'LESSON',
        scopeType: 'TEACHER_CURRENT',
        scopeId: 'tch000000001',
        metricKey: 'completed_total',
        valueNum: 8,
      }),
      makeFact({
        domain: 'FINANCE',
        scopeType: 'PLATFORM',
        scopeId: '',
        metricKey: 'consumed_points',
        valueNum: 500,
      }),
      makeFact({
        domain: 'STUDENT',
        scopeType: 'PLATFORM',
        scopeId: '',
        metricKey: 'sleeping_student_ids',
        valueNum: 2,
        valueJson: ['stu000000001', 'stu000000002'],
      }),
    ];
    const { service } = buildQueryService(facts);

    const res = await service.getReport(
      { period: 'weekly', week: '2026-W51', listOffset: 0, listLimit: 20 },
      { role: 'TEACHER', accountId: 'acc000000001', teacherProfileId: 'tch000000001' }
    );

    expect(res.sections.lesson?.metrics.completed_total).toBe(8);
    expect(res.sections.finance).toBeUndefined();
    expect(res.sections.student).toBeUndefined();
    expect(res.sections.class).toBeUndefined();
    expect(res.lists).toEqual({});
  });

  it('returns empty sections for PENDING period', async () => {
    const { service } = buildQueryService([], makePeriodRecord({ status: 'PENDING', publishedRunId: null }));

    const res = await service.getReport(
      { period: 'weekly', week: '2026-W51', listOffset: 0, listLimit: 20 },
      { role: 'PRIMARY_ADMIN', accountId: 'adm000000001' }
    );

    expect(res.period.status).toBe('PENDING');
    expect(res.sections).toEqual({});
    expect(res.notes.length).toBeGreaterThan(0);
  });

  it('prevents cross-monitor leak of PLATFORM lists, teacher breakdowns, and class breakdowns', async () => {
    const facts: ReportMetricFactRecord[] = [
      makeFact({
        domain: 'LESSON',
        scopeType: 'PLATFORM',
        scopeId: '',
        metricKey: 'completed_total',
        valueNum: 50,
      }),
      makeFact({
        domain: 'LESSON',
        scopeType: 'HOLDER',
        scopeId: 'mon000000001',
        metricKey: 'completed_total',
        valueNum: 10,
      }),
      makeFact({
        domain: 'FINANCE',
        scopeType: 'HOLDER',
        scopeId: 'mon000000001',
        metricKey: 'salary_covered_lessons',
        valueNum: 8,
      }),
      makeFact({
        domain: 'STUDENT',
        scopeType: 'PLATFORM',
        scopeId: '',
        metricKey: 'sleeping_student_ids',
        valueNum: null,
        valueJson: ['stu000000001', 'stu000000002'],
      }),
      makeFact({
        domain: 'TEACHER',
        scopeType: 'TEACHER_CURRENT',
        scopeId: 'tch000000099',
        metricKey: 'completed_total',
        valueNum: 12,
      }),
      makeFact({
        domain: 'CLASS',
        scopeType: 'CLASS',
        scopeId: 'cls000000099',
        metricKey: 'class_bound_count',
        valueNum: 4,
      }),
    ];
    const { service } = buildQueryService(facts);

    const monitorRes = await service.getReport(
      { period: 'weekly', week: '2026-W51', listOffset: 0, listLimit: 20 },
      { role: 'MONITOR', accountId: 'mon000000001' }
    );
    expect(monitorRes.lists).toEqual({});
    expect(monitorRes.sections.teacher?.teachers).toBeUndefined();
    expect(monitorRes.sections.class?.classes).toBeUndefined();
    expect(monitorRes.sections.lesson?.metrics.completed_total).toBe(10);

    const scopedAdminRes = await service.getReport(
      {
        period: 'weekly',
        week: '2026-W51',
        monitorId: 'mon000000001',
        listOffset: 0,
        listLimit: 20,
      },
      { role: 'PRIMARY_ADMIN', accountId: 'adm000000001' }
    );
    expect(scopedAdminRes.lists).toEqual({});
    expect(scopedAdminRes.sections.finance?.uncoveredLessons).toBe(2);
  });

  it('skips historical negative cycle rows in listPeriods without throwing', async () => {
    const sourceMapper = {
      checkTablesReady: jest.fn().mockResolvedValue(true),
    } as unknown as ReportSourceMapper;
    const periodMapper = {
      listByType: jest.fn().mockResolvedValue([
        makePeriodRecord({
          id: 'rptper0000c0',
          periodType: 'CYCLE',
          periodKey: 'C0',
          periodStart: '2026-11-30',
          periodEnd: '2026-12-27',
        }),
        makePeriodRecord({
          id: 'rptper000cm1',
          periodType: 'CYCLE',
          periodKey: 'C-1',
          periodStart: '2026-11-02',
          periodEnd: '2026-11-29',
        }),
      ]),
    } as unknown as ReportPeriodMapper;
    const factMapper = {} as unknown as ReportMetricFactMapper;

    const service = new ReportQueryService(sourceMapper, periodMapper, factMapper, undefined, {
      anchorMonday: '2026-11-30',
      now: fixedNow,
    });

    const result = await service.listPeriods(
      { period: 'cycle', limit: 12 },
      { role: 'PRIMARY_ADMIN', accountId: 'adm000000001' }
    );
    expect(result.period).toBe('cycle');
    expect(result.items.map((item) => item.key)).toEqual(['C0']);
  });
});

// Keep unused mock reference guard clean
void createMockDb;
