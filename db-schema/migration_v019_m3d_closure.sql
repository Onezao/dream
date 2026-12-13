-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v019: M3D Closure - Hold Skipped Weeks on Course Orders
-- Scope: Add `hold_skipped_weeks` JSONB column to `dream.course_orders` to record
--        partially or fully skipped hold weeks during auto-renewal slot reservation.

BEGIN;

ALTER TABLE dream.course_orders
  ADD COLUMN IF NOT EXISTS hold_skipped_weeks JSONB DEFAULT NULL;

COMMENT ON COLUMN dream.course_orders.hold_skip_reason IS
  'Auto-renewal hold skip reason: HOLD_PORT_NOT_READY | ZERO_FREE_WEEKS | PARTIAL_CONFLICT_SKIPPED';

COMMENT ON COLUMN dream.course_orders.hold_skipped_weeks IS
  'JSON array of skipped hold weeks during auto-renewal: Array<{ weekIndex: number; lessonDate: string; reason: string }>';

COMMIT;
