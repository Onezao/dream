/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import { ReportPeriodMapper } from '../../src/db/ReportPeriodMapper.js';
import { ReportMetricFactMapper } from '../../src/db/ReportMetricFactMapper.js';
import { ReportJobStepMapper } from '../../src/db/ReportJobStepMapper.js';
import { ReportSourceMapper } from '../../src/db/ReportSourceMapper.js';
import {
  REPORT_DICT_VERSION,
  REPORT_METRIC_CATALOG,
  REPORT_RATIO_CATALOG,
  isMetricVisibleToRole,
} from '../../src/modules/reports/ReportMetricCatalog.js';
import { ReportPeriodResolver } from '../../src/modules/reports/ReportPeriodResolver.js';
import { reportQuerySchema } from '../../src/modules/reports/reports.types.js';

function createMockDb(overrides?: {
  executeQuery?: jest.Mock;
  getOne?: jest.Mock;
}): DatabaseService {
  return {
    executeQuery: overrides?.executeQuery ?? jest.fn().mockResolvedValue([]),
    getOne: overrides?.getOne ?? jest.fn().mockResolvedValue(null),
  } as unknown as DatabaseService;
}

function createMockClient(queryMock?: jest.Mock): PoolClient {
  return {
    query: queryMock ?? jest.fn().mockResolvedValue({ rows: [] }),
  } as unknown as PoolClient;
}

describe('ReportSourceMapper zero-write source guard', () => {
  it('contains zero SQL write or DDL keywords', () => {
    const filePath = path.resolve(__dirname, '../../src/db/ReportSourceMapper.ts');
    const source = fs.readFileSync(filePath, 'utf8');
    const forbiddenPatterns = [
      /\bINSERT\s+INTO\b/i,
      /\bUPDATE\s+/i,
      /\bDELETE\s+FROM\b/i,
      /\bMERGE\s+INTO\b/i,
      /\bTRUNCATE\b/i,
      /\bDROP\s+/i,
    ];
    for (const pattern of forbiddenPatterns) {
      expect(source).not.toMatch(pattern);
    }
  });
});

describe('ReportPeriodMapper', () => {
  it('upserts pending periods with dream. prefix and 12-char id', async () => {
    const now = new Date('2026-12-21T04:00:00Z');
    const getOne = jest.fn().mockResolvedValue({
      id: 'rptper000001',
      period_type: 'WEEK',
      period_key: '2026-W51',
      period_start: '2026-12-14',
      period_end: '2026-12-20',
      status: 'PENDING',
      published_run_id: null,
      published_run_started_at: null,
      dict_version: 1,
      as_of_occurrence_at: null,
      as_of_settlement_at: null,
      as_of_snapshot_at: null,
      created_at: now,
      updated_at: now,
    });
    const mapper = new ReportPeriodMapper(createMockDb({ getOne }));

    const result = await mapper.upsertPending({
      periodType: 'WEEK',
      periodKey: '2026-W51',
      periodStart: '2026-12-14',
      periodEnd: '2026-12-20',
      dictVersion: 1,
    });

    expect(result.periodKey).toBe('2026-W51');
    expect(result.status).toBe('PENDING');
    expect(getOne).toHaveBeenCalledTimes(1);
    const [sql, params] = getOne.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('dream.report_periods');
    expect(String(params[0])).toHaveLength(12);
  });

  it('uses monotonic CAS guard when publishing a run', async () => {
    const startedAt = new Date('2026-12-21T04:00:00Z');
    const getOne = jest.fn().mockResolvedValue(null);
    const mapper = new ReportPeriodMapper(createMockDb({ getOne }));

    const result = await mapper.publishRunMonotonic({
      periodType: 'WEEK',
      periodKey: '2026-W51',
      runId: 'run000000001',
      runStartedAt: startedAt,
      dictVersion: 1,
      asOfOccurrenceAt: startedAt,
    });

    expect(result).toBeNull();
    const [sql, params] = getOne.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('published_run_started_at IS NULL OR published_run_started_at <= $4::timestamptz');
    expect(params[2]).toBe('run000000001');
  });

  it('lists periods by type and marks pending periods as failed', async () => {
    const executeQuery = jest
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'rptper000002',
          period_type: 'DAY',
          period_key: '2026-12-20',
          period_start: '2026-12-20',
          period_end: '2026-12-20',
          status: 'PUBLISHED',
          published_run_id: 'run000000002',
          published_run_started_at: '2026-12-21T04:00:00Z',
          dict_version: 1,
          as_of_occurrence_at: '2026-12-21T04:02:00Z',
          as_of_settlement_at: null,
          as_of_snapshot_at: null,
          created_at: '2026-12-21T04:00:00Z',
          updated_at: '2026-12-21T04:02:00Z',
        },
      ])
      .mockResolvedValueOnce([{ id: 'rptper000003' }]);

    const mapper = new ReportPeriodMapper(createMockDb({ executeQuery }));
    const listed = await mapper.listByType('DAY', 14);
    expect(listed).toHaveLength(1);
    expect(listed[0].publishedRunId).toBe('run000000002');

    const failed = await mapper.markFailed('DAY', '2026-12-19');
    expect(failed).toBe(true);
    const [failSql] = executeQuery.mock.calls[1] as [string, unknown[]];
    expect(failSql).toContain("status <> 'PUBLISHED'");
  });
});

describe('ReportMetricFactMapper', () => {
  it('replaces domain facts inside caller transaction client', async () => {
    const queryMock = jest.fn().mockResolvedValue({ rows: [] });
    const client = createMockClient(queryMock);
    const mapper = new ReportMetricFactMapper(createMockDb());

    const count = await mapper.replaceDomainFacts(
      {
        periodType: 'DAY',
        periodKey: '2026-12-20',
        runId: 'run000000001',
        domain: 'LESSON',
        facts: [
          {
            scopeType: 'PLATFORM',
            metricKey: 'completed_total',
            valueNum: 42,
            asOfAt: new Date('2026-12-21T04:01:00Z'),
          },
          {
            scopeType: 'PLATFORM',
            metricKey: 'attended_student_ids',
            valueJson: ['stu000000001'],
            asOfAt: new Date('2026-12-21T04:01:00Z'),
          },
        ],
      },
      client
    );

    expect(count).toBe(2);
    expect(queryMock).toHaveBeenCalledTimes(2);
    expect((queryMock.mock.calls[0] as [string])[0]).toContain('DELETE FROM dream.report_metric_facts');
    expect((queryMock.mock.calls[1] as [string])[0]).toContain('INSERT INTO dream.report_metric_facts');
  });

  it('queries published facts by prefix and cleans up unpublished/orphan rows', async () => {
    const executeQuery = jest
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'fact00000001',
          period_type: 'WEEK',
          period_key: '2026-W51',
          run_id: 'run000000001',
          domain: 'LESSON',
          scope_type: 'PLATFORM',
          scope_id: '',
          metric_key: 'completed_total',
          value_num: '120',
          value_json: null,
          as_of_at: '2026-12-21T04:01:00Z',
          created_at: '2026-12-21T04:01:00Z',
        },
      ])
      .mockResolvedValueOnce([{ id: 'oldfact00001' }])
      .mockResolvedValueOnce([{ id: 'orphan000001' }]);

    const mapper = new ReportMetricFactMapper(createMockDb({ executeQuery }));
    const facts = await mapper.findPublishedFactsByPeriod('WEEK', '2026-W51', 'run000000001', {
      domain: 'LESSON',
      scopeType: 'PLATFORM',
    });
    expect(facts).toHaveLength(1);
    expect(facts[0].valueNum).toBe(120);

    const removedOld = await mapper.deleteUnpublishedByRun('WEEK', '2026-W51', 'run000000001');
    expect(removedOld).toBe(1);

    const removedOrphans = await mapper.deleteOrphanFactsOlderThan(new Date('2026-12-14T00:00:00Z'));
    expect(removedOrphans).toBe(1);
  });
});

describe('ReportJobStepMapper', () => {
  it('registers steps idempotently, acquires lease via CAS, and updates status', async () => {
    const stepRow = {
      id: 'step00000001',
      job_key: 'report-rollup',
      logical_date: '2026-12-21',
      run_id: 'run000000001',
      run_started_at: '2026-12-21T04:00:00Z',
      step_key: 'WEEK:2026-W51:LESSON',
      step_order: 1,
      status: 'DONE',
      attempt: 1,
      lease_until: '2026-12-21T04:10:00Z',
      started_at: '2026-12-21T04:00:01Z',
      finished_at: '2026-12-21T04:00:05Z',
      rows_written: 15,
      error_code: null,
      error_message: null,
      created_at: '2026-12-21T04:00:00Z',
      updated_at: '2026-12-21T04:00:05Z',
    };
    const executeQuery = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'step00000001' }])
      .mockResolvedValueOnce([{ id: 'step00000001' }])
      .mockResolvedValueOnce([{ id: 'step00000001' }])
      .mockResolvedValueOnce([{ id: 'oldstep00001' }])
      .mockResolvedValueOnce([stepRow]);
    const getOne = jest.fn().mockResolvedValue(stepRow);
    const mapper = new ReportJobStepMapper(createMockDb({ executeQuery, getOne }));

    const registered = await mapper.registerStepsIdempotent([
      {
        jobKey: 'report-rollup',
        logicalDate: '2026-12-21',
        runId: 'run000000001',
        runStartedAt: new Date('2026-12-21T04:00:00Z'),
        stepKey: 'WEEK:2026-W51:LESSON',
        stepOrder: 1,
      },
    ]);
    expect(registered).toBe(1);
    expect((executeQuery.mock.calls[0] as [string])[0]).toContain(
      'ON CONFLICT (job_key, logical_date, step_key) DO NOTHING'
    );

    const acquired = await mapper.acquireLease('report-rollup', '2026-12-21', 600);
    expect(acquired).toBe(true);
    expect((executeQuery.mock.calls[1] as [string])[0]).toContain(
      'lease_until IS NULL OR lease_until < NOW()'
    );

    expect(await mapper.renewLease('report-rollup', '2026-12-21', 600)).toBe(1);
    expect(await mapper.skipSupersededRuns('report-rollup', '2026-12-21')).toBe(1);

    const latest = await mapper.findLatestRunForJobDate('report-rollup', '2026-12-21');
    expect(latest?.runId).toBe('run000000001');
    expect(latest?.steps).toHaveLength(1);

    const done = await mapper.markStepDone('step00000001', 15);
    expect(done?.status).toBe('DONE');
    expect(done?.rowsWritten).toBe(15);
  });
});

describe('ReportSourceMapper', () => {
  it('sets local timeouts, checks readiness, and detects pending lessons', async () => {
    const clientQuery = jest.fn().mockResolvedValue({ rows: [] });
    const client = createMockClient(clientQuery);
    const getOne = jest
      .fn()
      .mockResolvedValueOnce({ periods_ok: true, facts_ok: true, steps_ok: true })
      .mockResolvedValueOnce({ has_pending: false });
    const executeQuery = jest.fn().mockResolvedValueOnce([{ week_start_date: '2026-12-14' }]);

    const mapper = new ReportSourceMapper(createMockDb({ getOne, executeQuery }));
    await mapper.setStatementTimeouts(client, 10000, 2000);
    expect(clientQuery).toHaveBeenCalledWith('SET LOCAL statement_timeout = 10000;');
    expect(clientQuery).toHaveBeenCalledWith('SET LOCAL lock_timeout = 2000;');

    expect(await mapper.checkTablesReady()).toBe(true);
    expect(await mapper.hasPendingScheduledLessonsForDate('2026-12-20')).toBe(false);
    expect(await mapper.findUnsettledPeriodBounds('2026-10-01')).toEqual(['2026-12-14']);
  });

  it('preserves pure group-class students via UNION ALL + LEFT JOIN and counts renewal_pending_count', async () => {
    const executeQuery = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const mapper = new ReportSourceMapper(createMockDb({ executeQuery }));

    await mapper.findStudentAggregates('2026-12-14', '2026-12-20');

    const [activitiesSql] = executeQuery.mock.calls[0] as [string];
    expect(activitiesSql).toContain('all_completed_dates');
    expect(activitiesSql).toContain('UNION ALL');
    expect(activitiesSql).toContain('LEFT JOIN all_completed_dates');
    expect(activitiesSql).not.toContain('INNER JOIN dream.timeslots t_all');

    const [renewalsSql] = executeQuery.mock.calls[2] as [string];
    expect(renewalsSql).toContain("co.source = 'AUTO_RENEWAL'");
    expect(renewalsSql).toContain("co.status = 'PENDING_CONFIRM'");
    expect(renewalsSql).toContain('renewal_pending_count');
  });

  it('includes both RENEWAL_HOLD and PRE_SCHEDULE_HOLD in daily snapshot hold counts and queries unclaimedTrialExpiringIds', async () => {
    const executeQuery = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ holder_account_id: 'mon000000001', hold_count: '4' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ student_profile_id: 'stu_trial_01' }])
      .mockResolvedValueOnce([{ student_profile_id: 'stu_exp_001' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const mapper = new ReportSourceMapper(createMockDb({ executeQuery }));

    const result = await mapper.findDailySnapshotData('2026-12-20', undefined, 30);

    expect(result.renewalHoldCounts).toEqual([
      { holderAccountId: 'mon000000001', holdCount: 4 },
    ]);
    expect(result.unclaimedTrialIds).toEqual(['stu_trial_01']);
    expect(result.unclaimedTrialExpiringIds).toEqual(['stu_exp_001']);
    const [holdSql] = executeQuery.mock.calls[1] as [string];
    expect(holdSql).toContain("occ.occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')");
    const [expiringSql, expiringParams] = executeQuery.mock.calls[4] as [string, unknown[]];
    expect(expiringSql).toContain('latest_class_exit_at');
    expect(expiringSql).toContain('GREATEST(');
    expect(expiringSql).toContain("ts.slot_kind = 'ONE_ON_ONE'");
    expect(expiringSql).toContain("cs.status = 'ACTIVE'");
    expect(expiringSql).toContain('<= 5');
    expect(expiringParams).toEqual(['2026-12-20', 30]);
  });

  it('windows paid_events CTE by date range and computes covered_consumed_points_sum', async () => {
    const executeQuery = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const mapper = new ReportSourceMapper(createMockDb({ executeQuery }));

    await mapper.findFinanceAggregates('2026-12-14', '2026-12-20');

    const [purchasesSql] = executeQuery.mock.calls[0] as [string];
    expect(purchasesSql).toContain("esl.created_at >= ($1::date AT TIME ZONE 'Asia/Shanghai')");
    expect(purchasesSql).toContain("esl.created_at < (($2::date + 1) AT TIME ZONE 'Asia/Shanghai')");

    const [salariesSql] = executeQuery.mock.calls[3] as [string];
    expect(salariesSql).toContain('covered_consumed_points_sum');
    expect(salariesSql).toContain('INNER JOIN dream.timeslots t');
    expect(salariesSql).toContain('tsr.trial_total_points IS NOT NULL');
  });

  it('computes open slots bands and todayOpenSlots from weekly templates, overrides, and occupancies', async () => {
    // 2026-12-21 is Monday (weekdayKey = '1')
    const executeQuery = jest
      .fn()
      .mockResolvedValueOnce([
        {
          teacher_profile_id: 'tch000000001',
          slots_by_day: {
            '1': ['09:00', '13:00', '19:00'],
            '2': ['10:00'],
          },
        },
      ])
      .mockResolvedValueOnce([
        {
          teacher_id: 'tch000000001',
          lesson_date: '2026-12-21',
          slot_start_at: '09:00:00',
          override_type: 'LOCKED_UNAVAILABLE',
        },
        {
          teacher_id: 'tch000000001',
          lesson_date: '2026-12-21',
          slot_start_at: '20:00:00',
          override_type: 'TEMP_OPEN',
        },
      ])
      .mockResolvedValueOnce([
        {
          teacher_id: 'tch000000001',
          lesson_date: '2026-12-21',
          slot_start_at: '13:00:00',
        },
      ]);

    const mapper = new ReportSourceMapper(createMockDb({ executeQuery }));
    const rows = await mapper.findTeacherOpenSlotsForSnapshot('2026-12-21');

    expect(rows).toEqual([
      {
        teacherProfileId: 'tch000000001',
        band1: 1, // Tuesday 10:00 (Monday 09:00 locked)
        band2: 0, // Monday 13:00 occupied
        band3: 2, // Monday 19:00 template + 20:00 TEMP_OPEN
        todayOpenSlots: 2, // Monday 19:00 + 20:00
      },
    ]);
  });
});

describe('ReportPeriodResolver & Catalog & Zod', () => {
  const anchorMonday = '2026-01-05';

  it('resolves DAY, WEEK, and CYCLE bounds and previous periods accurately', () => {
    const day = ReportPeriodResolver.resolvePeriodBounds('DAY', '2026-12-20');
    expect(day.periodStart).toBe('2026-12-20');
    expect(day.periodEnd).toBe('2026-12-20');
    expect(ReportPeriodResolver.resolvePreviousPeriod('DAY', '2026-12-20')?.periodKey).toBe(
      '2026-12-19'
    );

    const week = ReportPeriodResolver.resolvePeriodForDate('WEEK', '2026-12-20');
    expect(week.periodKey).toBe('2026-W51');
    expect(week.periodStart).toBe('2026-12-14');
    expect(week.periodEnd).toBe('2026-12-20');
    expect(ReportPeriodResolver.resolvePreviousPeriod('WEEK', '2026-W51')?.periodKey).toBe(
      '2026-W50'
    );

    const cycle = ReportPeriodResolver.resolvePeriodForDate('CYCLE', '2026-02-02', anchorMonday);
    expect(cycle.periodKey).toBe('C1');
    expect(cycle.periodStart).toBe('2026-02-02');
    expect(cycle.periodEnd).toBe('2026-03-01');
    expect(
      ReportPeriodResolver.resolvePreviousPeriod('CYCLE', 'C1', anchorMonday)?.periodKey
    ).toBe('C0');
    expect(ReportPeriodResolver.resolvePreviousPeriod('CYCLE', 'C0', anchorMonday)).toBeNull();
  });

  it('enforces 12-month lookback and builds deduplicated recompute sets', () => {
    expect(ReportPeriodResolver.isWithinLookback('2025-12-21', '2026-12-21')).toBe(true);
    expect(ReportPeriodResolver.isWithinLookback('2025-12-20', '2026-12-21')).toBe(false);
    expect(ReportPeriodResolver.isWithinLookback('2026-12-22', '2026-12-21')).toBe(false);

    const recompute = ReportPeriodResolver.buildRecomputeSet('2026-12-21', anchorMonday, {
      unsettledPeriods: [
        { periodType: 'WEEK', periodKey: '2026-W48' },
        { periodType: 'WEEK', periodKey: '2026-W30' },
      ],
    });
    const keys = recompute.map((item) => `${item.periodType}:${item.periodKey}`);
    expect(keys.filter((k) => k.startsWith('DAY:'))).toHaveLength(7);
    expect(keys).toContain('WEEK:2026-W48');
    expect(keys).not.toContain('WEEK:2026-W30');
  });

  it('skips negative cycle keys before anchorMonday and in unsettledPeriods', () => {
    const recompute = ReportPeriodResolver.buildRecomputeSet('2026-01-08', anchorMonday, {
      windowDays: 7,
      unsettledPeriods: [
        { periodType: 'CYCLE', periodKey: 'C-1' },
        { periodType: 'CYCLE', periodKey: 'C0' },
      ],
    });
    const keys = recompute.map((item) => `${item.periodType}:${item.periodKey}`);
    expect(keys.filter((k) => k.startsWith('DAY:'))).toHaveLength(7);
    expect(keys).toContain('WEEK:2026-W01');
    expect(keys).toContain('WEEK:2026-W02');
    expect(keys).toContain('CYCLE:C0');
    expect(keys).not.toContain('CYCLE:C-1');
    expect(ReportPeriodResolver.isValidCycleKey('C0')).toBe(true);
    expect(ReportPeriodResolver.isValidCycleKey('C12')).toBe(true);
    expect(ReportPeriodResolver.isValidCycleKey('C-1')).toBe(false);
  });

  it('validates catalog visibility, removed metrics, CYCLE-only trial conversion, and Zod constraints', () => {
    expect(REPORT_DICT_VERSION).toBe(1);
    expect(REPORT_METRIC_CATALOG.length).toBeGreaterThan(40);
    expect(REPORT_RATIO_CATALOG.length).toBe(9);
    expect(REPORT_METRIC_CATALOG.some((m) => m.key === 'late_change_over_24h')).toBe(false);
    expect(REPORT_RATIO_CATALOG.some((r) => r.key === 'late_change_under_3h_rate')).toBe(false);
    expect(REPORT_METRIC_CATALOG.some((m) => m.key === 'renewal_pending_count')).toBe(true);
    expect(REPORT_METRIC_CATALOG.some((m) => m.key === 'salary_covered_consumed_points')).toBe(true);
    expect(
      REPORT_METRIC_CATALOG.find((m) => m.key === 'trial_converted_ids')?.availablePeriods
    ).toEqual(['CYCLE']);
    expect(
      REPORT_RATIO_CATALOG.find((r) => r.key === 'trial_conversion_rate')?.availablePeriods
    ).toEqual(['CYCLE']);
    expect(isMetricVisibleToRole('salary_cost_points', 'PRIMARY_ADMIN')).toBe(true);
    expect(isMetricVisibleToRole('salary_cost_points', 'ADMIN')).toBe(false);
    expect(isMetricVisibleToRole('salary_covered_consumed_points', 'PRIMARY_ADMIN')).toBe(true);
    expect(isMetricVisibleToRole('salary_covered_consumed_points', 'ADMIN')).toBe(false);
    expect(isMetricVisibleToRole('consumed_points', 'TEACHER')).toBe(false);

    expect(
      reportQuerySchema.safeParse({ period: 'weekly', week: '2026-W51' }).success
    ).toBe(true);
    expect(
      reportQuerySchema.safeParse({ period: 'weekly', date: '2026-12-20' }).success
    ).toBe(false);
  });
});
