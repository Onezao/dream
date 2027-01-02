-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- ============================================================
-- migration_v027_home_badges_partial_indexes.sql
-- M0-T6: Add two minimal CONCURRENTLY partial indexes for
--        GET /api/dream/v1/me/home-badges?scope=all admin probes.
--
-- IMPORTANT:
--   - Do NOT wrap in BEGIN / COMMIT (CREATE INDEX CONCURRENTLY cannot
--     run inside a transaction block).
--   - Zero changes to dream.timeslots or dream.attendance_anomalies indexes.
--   - After execution, verify both indexes are VALID via:
--       SELECT c.relname, i.indisvalid
--       FROM pg_index i
--       JOIN pg_class c ON c.oid = i.indexrelid
--       JOIN pg_namespace n ON n.oid = c.relnamespace
--       WHERE n.nspname = 'dream'
--         AND c.relname IN (
--           'idx_transfer_orders_pending_confirm',
--           'idx_teacher_salary_reports_pending_payout'
--         );
--     Expect indisvalid = true for both rows.
-- ============================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_transfer_orders_pending_confirm
  ON dream.transfer_orders (id)
  WHERE status = 'PENDING_CONFIRM';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_teacher_salary_reports_pending_payout
  ON dream.teacher_salary_reports (id)
  WHERE status IN ('DRAFT_REVIEW', 'READY_TO_PAY');
