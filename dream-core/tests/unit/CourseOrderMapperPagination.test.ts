/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import {
  CourseOrderMapper,
  escapeLikePattern,
  type CourseOrderRow,
} from '../../src/index.js';

function createMockDb(rows: CourseOrderRow[] = [], count = 0) {
  return {
    executeQuery: jest.fn().mockResolvedValue(rows),
    getOne: jest.fn().mockResolvedValue({ cnt: count }),
  } as unknown as DatabaseService & { executeQuery: jest.Mock; getOne: jest.Mock };
}

function makeOrderRow(overrides: Partial<CourseOrderRow> = {}): CourseOrderRow {
  const now = new Date('2027-01-02T00:00:00Z');
  return {
    id: 'ord000000001',
    order_kind: 'ONE_ON_ONE',
    source: 'MANUAL',
    status: 'PENDING_CONFIRM',
    student_profile_id: 'stu000000001',
    parent_account_id: 'par000000001',
    class_id: null,
    holder_account_id: 'mon000000001',
    intended_teacher_profile_id: 'tch000000001',
    has_extra_prep_fee: false,
    total_lessons: 4,
    expected_points: 400,
    received_points: 400,
    force_submit_reason: null,
    cancel_reason: null,
    negotiation_status: null,
    negotiation_tags: null,
    negotiation_note: null,
    has_proof: false,
    has_deduction: false,
    refundable_unscheduled_count: 0,
    renewal_cycle_start: null,
    renewal_target_key: null,
    overdue_cancel_at: null,
    pre_schedule_kind: null,
    idempotency_key: null,
    hold_skip_reason: null,
    hold_skipped_weeks: null,
    linked_dissolved_class_id: null,
    business_remark: null,
    edit_version: 0,
    created_by: 'adm000000001',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('escapeLikePattern', () => {
  it('escapes backslash, percent, and underscore characters', () => {
    expect(escapeLikePattern('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
    expect(escapeLikePattern('Alice')).toBe('Alice');
  });
});

describe('CourseOrderMapper pagination & filtering', () => {
  it('uses a paged CTE without COUNT(*) OVER() and skips optional joins when not needed', async () => {
    const db = createMockDb([makeOrderRow()], 42);
    const mapper = new CourseOrderMapper(db);

    const createdFrom = new Date('2026-12-31T16:00:00.000Z');
    const createdTo = new Date('2027-01-31T16:00:00.000Z');

    const result = await mapper.listPageByFilter({
      source: 'PRE_SCHEDULED',
      createdFrom,
      createdTo,
      limit: 20,
      offset: 40,
    });

    expect(result.total).toBe(42);
    expect(result.items).toHaveLength(1);

    const [pageSql, pageParams] = db.executeQuery.mock.calls[0];
    const [countSql, countParams] = db.getOne.mock.calls[0];

    // No window function COUNT(*) OVER()
    expect(pageSql).not.toMatch(/COUNT\(\*\)\s+OVER\s*\(/i);
    // Locks page rows in CTE before evaluating correlated subqueries
    expect(pageSql).toMatch(/WITH\s+paged\s+AS\s*\(/i);
    expect(pageSql).toMatch(/FROM\s+paged\s+o/i);
    expect(pageSql).toContain('has_deduction');
    expect(pageSql).toContain('refundable_unscheduled_count');
    // 4-level priority ORDER BY present
    expect(pageSql).toContain("WHEN 'PENDING_CONFIRM' THEN 0");
    expect(pageSql).toContain("o.source = 'PRE_SCHEDULED' AND o.has_proof = TRUE");
    expect(pageSql).toContain("o.source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED') THEN 0");
    expect(pageSql).toContain('o.created_at DESC');
    expect(pageSql).toContain('o.id DESC');
    // Filter params
    expect(pageSql).toContain('o.source = $1');
    expect(pageSql).toContain('o.created_at >= $2');
    expect(pageSql).toContain('o.created_at < $3');
    expect(pageParams).toEqual(['PRE_SCHEDULED', createdFrom, createdTo, 20, 40]);

    // Pure count SQL: no correlated subqueries, no ORDER BY, no unnecessary joins
    expect(countSql).toContain('SELECT COUNT(*)::int AS cnt');
    expect(countSql).not.toContain('credit_deduction_order_slices');
    expect(countSql).not.toContain('dream.timeslots');
    expect(countSql).not.toMatch(/ORDER BY/i);
    expect(countSql).not.toContain('dream.classes');
    expect(countSql).not.toContain('dream.student_profiles');
    expect(countParams).toEqual(['PRE_SCHEDULED', createdFrom, createdTo]);
  });

  it('escapes ILIKE wildcards and excludes real_name / contact fields when keyword is set', async () => {
    const db = createMockDb([], 0);
    const mapper = new CourseOrderMapper(db);

    await mapper.listPageByFilter({
      keyword: '50%_off\\x',
      limit: 20,
      offset: 0,
    });

    const [pageSql, pageParams] = db.executeQuery.mock.calls[0];
    const [countSql, countParams] = db.getOne.mock.calls[0];

    expect(pageSql).toContain('LEFT JOIN dream.student_profiles orig_sp ON orig_sp.id = o.student_profile_id');
    expect(pageSql).toContain('LEFT JOIN dream.classes grp_cls ON grp_cls.id = o.class_id');
    expect(countSql).toContain('LEFT JOIN dream.student_profiles orig_sp ON orig_sp.id = o.student_profile_id');
    expect(countSql).toContain('LEFT JOIN dream.classes grp_cls ON grp_cls.id = o.class_id');

    for (const sql of [pageSql, countSql]) {
      expect(sql).toContain("o.id ILIKE $1 ESCAPE '\\'");
      expect(sql).toContain("orig_sp.nickname ILIKE $1 ESCAPE '\\'");
      expect(sql).toContain("orig_sp.english_name ILIKE $1 ESCAPE '\\'");
      expect(sql).toContain("grp_cls.name ILIKE $1 ESCAPE '\\'");
      expect(sql).toContain("grp_cls.short_name ILIKE $1 ESCAPE '\\'");
      expect(sql).not.toContain('real_name');
      expect(sql).not.toContain('contact_info');
      expect(sql).not.toContain('trial_contact');
    }

    expect(pageParams).toEqual(['%50\\%\\_off\\\\x%', 20, 0]);
    expect(countParams).toEqual(['%50\\%\\_off\\\\x%']);
  });

  it('listPageByHolderOrTeacherMonitor applies collaborator semi-joins and CTE pagination', async () => {
    const db = createMockDb([makeOrderRow()], 9);
    const mapper = new CourseOrderMapper(db);

    const result = await mapper.listPageByHolderOrTeacherMonitor(
      'mon000000001',
      'mprof0000001',
      {
        keyword: 'Alice',
        limit: 20,
        offset: 0,
      }
    );

    expect(result.total).toBe(9);
    const [pageSql, pageParams] = db.executeQuery.mock.calls[0];
    expect(pageSql).not.toMatch(/COUNT\(\*\)\s+OVER\s*\(/i);
    expect(pageSql).toMatch(/WITH\s+paged\s+AS\s*\(/i);
    expect(pageSql).toContain('o.holder_account_id = $1');
    expect(pageSql).toContain('t.monitor_profile_id = $2');
    expect(pageSql).toContain("orig_sp.nickname ILIKE $3 ESCAPE '\\'");
    expect(pageParams).toEqual(['mon000000001', 'mprof0000001', '%Alice%', 20, 0]);
  });

  it('listPageByHolderOrTeacherMonitor narrows strictly to holder when hasRefundableUnscheduled is true', async () => {
    const db = createMockDb([], 0);
    const mapper = new CourseOrderMapper(db);

    await mapper.listPageByHolderOrTeacherMonitor('mon000000001', 'mprof0000001', {
      hasRefundableUnscheduled: true,
      limit: 20,
      offset: 0,
    });

    const [pageSql, pageParams] = db.executeQuery.mock.calls[0];
    expect(pageSql).toContain('o.holder_account_id = $1');
    expect(pageSql).not.toContain('t.monitor_profile_id = $2');
    expect(pageParams).toEqual(['mon000000001', 20, 0]);
  });

  it('countPendingByFilter forces PENDING_CONFIRM with optional holderAccountId', async () => {
    const db = createMockDb([], 5);
    const mapper = new CourseOrderMapper(db);

    const cnt = await mapper.countPendingByFilter({ holderAccountId: 'mon000000001' });
    expect(cnt).toBe(5);

    const [sql, params] = db.getOne.mock.calls[0];
    expect(sql).toContain('SELECT COUNT(*)::int AS cnt');
    expect(sql).toContain('o.holder_account_id = $1');
    expect(sql).toContain('o.status = $2');
    expect(sql).not.toMatch(/ORDER BY/i);
    expect(sql).not.toContain('created_at >=');
    expect(params).toEqual(['mon000000001', 'PENDING_CONFIRM']);
  });

  it('countPendingByHolderOrTeacherMonitor forces PENDING_CONFIRM with monitor scope', async () => {
    const db = createMockDb([], 3);
    const mapper = new CourseOrderMapper(db);

    const cnt = await mapper.countPendingByHolderOrTeacherMonitor('mon000000001', 'mprof0000001');
    expect(cnt).toBe(3);

    const [sql, params] = db.getOne.mock.calls[0];
    expect(sql).toContain('SELECT COUNT(*)::int AS cnt');
    expect(sql).toContain('o.holder_account_id = $1');
    expect(sql).toContain('t.monitor_profile_id = $2');
    expect(sql).toContain('o.status = $3');
    expect(sql).not.toMatch(/ORDER BY/i);
    expect(params).toEqual(['mon000000001', 'mprof0000001', 'PENDING_CONFIRM']);
  });
});
