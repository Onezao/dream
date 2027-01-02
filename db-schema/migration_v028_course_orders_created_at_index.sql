-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- ============================================================
-- migration_v028_course_orders_created_at_index.sql
-- M2A-T2: Add non-blocking CONCURRENTLY index for admin/monitor
--         month-range filtering and created_at DESC ordering.
--
-- IMPORTANT:
--   - Do NOT wrap in BEGIN / COMMIT (CREATE INDEX CONCURRENTLY cannot
--     run inside a transaction block).
--   - Zero table structure changes.
--   - After execution, verify the index is VALID via:
--       SELECT c.relname, i.indisvalid
--       FROM pg_index i
--       JOIN pg_class c ON c.oid = i.indexrelid
--       JOIN pg_namespace n ON n.oid = c.relnamespace
--       WHERE n.nspname = 'dream'
--         AND c.relname = 'idx_course_orders_created_at';
--     Expect indisvalid = true.
-- ============================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_course_orders_created_at
  ON dream.course_orders (created_at DESC, id DESC);
