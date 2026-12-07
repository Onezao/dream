-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v017: Module 2A & 3A - Controlled Student Search & Verification Indexes
-- Scope: Add lowercase prefix pattern index on dream.student_profiles(nickname) for ACTIVE/UNBOUND
--        and latest PAID 1v1 course order index on dream.course_orders for holder verification.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_student_profiles_nickname_prefix
ON dream.student_profiles (LOWER(nickname) text_pattern_ops)
WHERE deleted_at IS NULL AND status IN ('ACTIVE', 'UNBOUND');

CREATE INDEX IF NOT EXISTS idx_course_orders_student_paid_latest
ON dream.course_orders (student_profile_id, updated_at DESC, id DESC)
WHERE order_kind = 'ONE_ON_ONE' AND status = 'PAID';

COMMIT;
