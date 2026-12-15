-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Read-only financial, credit conservation, scheduling occupancy, and entity lifecycle invariants audit.
-- Executed with: default_transaction_read_only = on

WITH checks AS (
  -- INV-01: PAID course orders must have total_lessons === count(timeslots)
  SELECT
    'INV-01' AS check_id,
    'ERROR' AS severity,
    'PAID order total_lessons matches timeslots count' AS description,
    COUNT(*)::int AS violation_count,
    COALESCE(ARRAY_AGG(o.id ORDER BY o.id) FILTER (WHERE o.id IS NOT NULL), ARRAY[]::text[]) AS sample_ids
  FROM dream.course_orders o
  LEFT JOIN (
    SELECT order_id, COUNT(*)::int AS ts_count
    FROM dream.timeslots
    GROUP BY order_id
  ) t ON t.order_id = o.id
  WHERE o.status = 'PAID'
    AND COALESCE(t.ts_count, 0) <> o.total_lessons

  UNION ALL

  -- INV-02: PAID course orders must have received_points === sum(timeslots.total_points)
  SELECT
    'INV-02',
    'ERROR',
    'PAID order received_points matches sum(timeslots.total_points)',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(o.id ORDER BY o.id) FILTER (WHERE o.id IS NOT NULL), ARRAY[]::text[])
  FROM dream.course_orders o
  LEFT JOIN (
    SELECT order_id, COALESCE(SUM(total_points), 0)::bigint AS ts_points
    FROM dream.timeslots
    GROUP BY order_id
  ) t ON t.order_id = o.id
  WHERE o.status = 'PAID'
    AND COALESCE(t.ts_points, 0) <> o.received_points

  UNION ALL

  -- INV-03: Non-PAID orders (PENDING_CONFIRM / CANCELLED) must have 0 timeslots
  SELECT
    'INV-03',
    'ERROR',
    'Non-PAID orders have zero timeslots',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(DISTINCT o.id ORDER BY o.id), ARRAY[]::text[])
  FROM dream.course_orders o
  JOIN dream.timeslots ts ON ts.order_id = o.id
  WHERE o.status <> 'PAID'

  UNION ALL

  -- INV-04: Funds holder lock red line: timeslot.holder_account_id === original order.holder_account_id
  SELECT
    'INV-04',
    'ERROR',
    'Timeslot holder_account_id strictly matches original order holder_account_id',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(ts.id ORDER BY ts.id), ARRAY[]::text[])
  FROM dream.timeslots ts
  JOIN dream.course_orders o ON o.id = ts.order_id
  WHERE ts.holder_account_id IS DISTINCT FROM o.holder_account_id

  UNION ALL

  -- INV-05A: Every SCHEDULED timeslot must have exactly 1 LESSON_PRIMARY occupancy matching original_teacher_id & time
  SELECT
    'INV-05A',
    'ERROR',
    'SCHEDULED timeslot has matching LESSON_PRIMARY occupancy',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(ts.id ORDER BY ts.id), ARRAY[]::text[])
  FROM dream.timeslots ts
  LEFT JOIN (
    SELECT
      timeslot_id,
      COUNT(*)::int AS cnt,
      MIN(teacher_id) AS teacher_id,
      MIN(lesson_date) AS lesson_date,
      MIN(slot_start_at) AS slot_start_at
    FROM dream.teacher_slot_occupancies
    WHERE occupancy_kind = 'LESSON_PRIMARY'
    GROUP BY timeslot_id
  ) occ ON occ.timeslot_id = ts.id
  WHERE ts.status = 'SCHEDULED'
    AND (
      COALESCE(occ.cnt, 0) <> 1
      OR occ.teacher_id IS DISTINCT FROM ts.original_teacher_id
      OR occ.lesson_date IS DISTINCT FROM ts.lesson_date
      OR occ.slot_start_at IS DISTINCT FROM ts.slot_start_at
    )

  UNION ALL

  -- INV-05B: Substituted SCHEDULED timeslot must have matching LESSON_SUB_COVER occupancy (and no orphan sub cover)
  SELECT
    'INV-05B',
    'ERROR',
    'SCHEDULED substitution LESSON_SUB_COVER occupancy matches current_teacher_id',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(ts.id ORDER BY ts.id), ARRAY[]::text[])
  FROM dream.timeslots ts
  LEFT JOIN (
    SELECT
      timeslot_id,
      COUNT(*)::int AS cnt,
      MIN(teacher_id) AS teacher_id,
      MIN(lesson_date) AS lesson_date,
      MIN(slot_start_at) AS slot_start_at
    FROM dream.teacher_slot_occupancies
    WHERE occupancy_kind = 'LESSON_SUB_COVER'
    GROUP BY timeslot_id
  ) occ ON occ.timeslot_id = ts.id
  WHERE ts.status = 'SCHEDULED'
    AND (
      (ts.current_teacher_id IS DISTINCT FROM ts.original_teacher_id AND (
        COALESCE(occ.cnt, 0) <> 1
        OR occ.teacher_id IS DISTINCT FROM ts.current_teacher_id
        OR occ.lesson_date IS DISTINCT FROM ts.lesson_date
        OR occ.slot_start_at IS DISTINCT FROM ts.slot_start_at
      ))
      OR (ts.current_teacher_id IS NOT DISTINCT FROM ts.original_teacher_id AND COALESCE(occ.cnt, 0) > 0)
    )

  UNION ALL

  -- INV-05C: Unscheduled or cancelled timeslots must not retain LESSON_PRIMARY or LESSON_SUB_COVER occupancies
  SELECT
    'INV-05C',
    'ERROR',
    'Unscheduled or cancelled timeslots have no orphan lesson occupancies',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(occ.id ORDER BY occ.id), ARRAY[]::text[])
  FROM dream.teacher_slot_occupancies occ
  JOIN dream.timeslots ts ON ts.id = occ.timeslot_id
  WHERE occ.occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER')
    AND ts.status IN ('UNSCHEDULED', 'CANCELLED')

  UNION ALL

  -- INV-06A: SCHEDULED timeslots must have complete schedule fields
  SELECT
    'INV-06A',
    'ERROR',
    'SCHEDULED timeslots have non-null time, teacher, and target fields',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(ts.id ORDER BY ts.id), ARRAY[]::text[])
  FROM dream.timeslots ts
  WHERE ts.status = 'SCHEDULED'
    AND (
      ts.lesson_date IS NULL
      OR ts.slot_start_at IS NULL
      OR ts.slot_end_at IS NULL
      OR ts.lesson_start_at IS NULL
      OR ts.lesson_end_at IS NULL
      OR ts.original_teacher_id IS NULL
      OR ts.current_teacher_id IS NULL
      OR (ts.slot_kind = 'ONE_ON_ONE' AND ts.actual_student_profile_id IS NULL)
    )

  UNION ALL

  -- INV-06B: UNSCHEDULED timeslots must have cleared schedule time/teacher fields
  SELECT
    'INV-06B',
    'ERROR',
    'UNSCHEDULED timeslots have cleared schedule time and teacher fields',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(ts.id ORDER BY ts.id), ARRAY[]::text[])
  FROM dream.timeslots ts
  WHERE ts.status = 'UNSCHEDULED'
    AND (
      ts.lesson_date IS NOT NULL
      OR ts.slot_start_at IS NOT NULL
      OR ts.lesson_start_at IS NOT NULL
      OR ts.original_teacher_id IS NOT NULL
      OR ts.current_teacher_id IS NOT NULL
    )

  UNION ALL

  -- INV-07: Archived or soft-deleted students must have no active future SCHEDULED timeslots
  SELECT
    'INV-07',
    'ERROR',
    'Archived or deleted students have no future SCHEDULED timeslots',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(ts.id ORDER BY ts.id), ARRAY[]::text[])
  FROM dream.timeslots ts
  JOIN dream.student_profiles sp ON sp.id = COALESCE(ts.actual_student_profile_id, ts.student_profile_id)
  WHERE ts.status = 'SCHEDULED'
    AND ts.lesson_start_at > NOW()
    AND (sp.status = 'ARCHIVED' OR sp.deleted_at IS NOT NULL)

  UNION ALL

  -- INV-08: Archived or dissolved group classes must have no active SCHEDULED timeslots
  SELECT
    'INV-08',
    'ERROR',
    'Archived or dissolved classes have no active SCHEDULED timeslots',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(ts.id ORDER BY ts.id), ARRAY[]::text[])
  FROM dream.timeslots ts
  JOIN dream.classes c ON c.id = ts.class_id
  WHERE ts.slot_kind = 'GROUP'
    AND ts.status = 'SCHEDULED'
    AND (c.status IN ('ARCHIVED', 'DISSOLVED_EARLY') OR c.deleted_at IS NOT NULL)

  UNION ALL

  -- INV-09: Credit deduction header totals match sum of credit_deduction_order_slices
  SELECT
    'INV-09',
    'ERROR',
    'Credit deductions totals match credit_deduction_order_slices sums',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(d.id ORDER BY d.id), ARRAY[]::text[])
  FROM dream.credit_deductions d
  LEFT JOIN (
    SELECT
      deduction_id,
      COALESCE(SUM(lesson_count), 0)::bigint AS sum_lessons,
      COALESCE(SUM(points), 0)::bigint AS sum_points
    FROM dream.credit_deduction_order_slices
    GROUP BY deduction_id
  ) s ON s.deduction_id = d.id
  WHERE COALESCE(s.sum_lessons, 0) <> d.total_lessons
     OR COALESCE(s.sum_points, 0) <> d.total_points

  UNION ALL

  -- INV-10A: Non-VOIDED transfer orders satisfy total_points = pre_pooled_points + cash_due_points and item count match
  SELECT
    'INV-10A',
    'ERROR',
    'Active transfer orders satisfy points equation and active item count',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(tr.id ORDER BY tr.id), ARRAY[]::text[])
  FROM dream.transfer_orders tr
  LEFT JOIN (
    SELECT
      transfer_order_id,
      COUNT(*)::int AS active_cnt,
      COALESCE(SUM(points_snapshot), 0)::bigint AS active_points
    FROM dream.transfer_order_items
    WHERE is_active_binding = TRUE
    GROUP BY transfer_order_id
  ) i ON i.transfer_order_id = tr.id
  WHERE tr.status <> 'VOIDED'
    AND (
      tr.total_points <> (tr.pre_pooled_points + tr.cash_due_points)
      OR tr.total_slot_count <> COALESCE(i.active_cnt, 0)
      OR tr.total_points <> COALESCE(i.active_points, 0)
    )

  UNION ALL

  -- INV-10B: Teacher salary reports satisfy payout = attendance + adjustments and item count match
  SELECT
    'INV-10B',
    'ERROR',
    'Teacher salary reports satisfy count equation and salary items match',
    COUNT(*)::int,
    COALESCE(ARRAY_AGG(sr.id ORDER BY sr.id), ARRAY[]::text[])
  FROM dream.teacher_salary_reports sr
  LEFT JOIN (
    SELECT salary_report_id, COUNT(*)::int AS item_cnt
    FROM dream.teacher_salary_items
    GROUP BY salary_report_id
  ) it ON it.salary_report_id = sr.id
  LEFT JOIN (
    SELECT salary_report_id, COALESCE(SUM(delta_count), 0)::int AS adj_net
    FROM dream.salary_adjustments
    GROUP BY salary_report_id
  ) adj ON adj.salary_report_id = sr.id
  WHERE sr.payout_settlement_total_count <> (sr.actual_attendance_total_count + sr.adjustment_net_count)
     OR sr.actual_attendance_total_count <> COALESCE(it.item_cnt, 0)
     OR sr.adjustment_net_count <> COALESCE(adj.adj_net, 0)
)
SELECT
  check_id,
  severity,
  description,
  violation_count,
  COALESCE(array_to_string(sample_ids[1:10], ','), '') AS sample_ids
FROM checks
ORDER BY check_id;
