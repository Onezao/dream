-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- M0-T7: Persisted parent browse unlock marker on dream.user_preferences
--        and one-time idempotent backfill for legacy unlocked parents.

-- 1. Persisted irreversible unlock timestamp (NULL = not yet unlocked)
ALTER TABLE dream.user_preferences
  ADD COLUMN IF NOT EXISTS parent_browse_unlocked_at TIMESTAMPTZ DEFAULT NULL;

-- 2. Idempotent one-time backfill for existing qualified parent accounts
WITH qualified_accounts AS (
  -- Condition 1: Paid 1v1 course order (by parent_account_id or non-deleted student)
  SELECT DISTINCT co.parent_account_id AS account_id
  FROM dream.course_orders co
  WHERE co.status = 'PAID'
    AND co.order_kind = 'ONE_ON_ONE'
    AND co.parent_account_id IS NOT NULL

  UNION

  SELECT DISTINCT sp.account_id
  FROM dream.course_orders co
  INNER JOIN dream.student_profiles sp ON sp.id = co.student_profile_id
  WHERE co.status = 'PAID'
    AND co.order_kind = 'ONE_ON_ONE'
    AND sp.account_id IS NOT NULL
    AND sp.deleted_at IS NULL

  UNION

  -- Condition 2a: Scheduled or completed timeslot (original or actual student)
  SELECT DISTINCT sp.account_id
  FROM dream.timeslots ts
  INNER JOIN dream.student_profiles sp
    ON sp.id = ts.student_profile_id OR sp.id = ts.actual_student_profile_id
  WHERE ts.status IN ('SCHEDULED', 'COMPLETED')
    AND sp.account_id IS NOT NULL
    AND sp.deleted_at IS NULL

  UNION

  -- Condition 2b: Historical SCHEDULED transition in entity_state_logs
  SELECT DISTINCT sp.account_id
  FROM dream.entity_state_logs esl
  INNER JOIN dream.timeslots ts ON ts.id = esl.entity_id
  INNER JOIN dream.student_profiles sp
    ON sp.id = ts.student_profile_id OR sp.id = ts.actual_student_profile_id
  WHERE esl.entity_type = 'TIMESLOT'
    AND esl.to_status = 'SCHEDULED'
    AND sp.account_id IS NOT NULL
    AND sp.deleted_at IS NULL

  UNION

  -- Condition 3: Any group class student binding (ACTIVE / CLASS_ARCHIVED_READONLY / REMOVED)
  SELECT DISTINCT sp.account_id
  FROM dream.class_students cs
  INNER JOIN dream.student_profiles sp ON sp.id = cs.student_profile_id
  WHERE sp.account_id IS NOT NULL
    AND sp.deleted_at IS NULL
)
INSERT INTO dream.user_preferences (
  id,
  account_id,
  locale,
  timezone,
  parent_browse_unlocked_at,
  created_at,
  updated_at
)
SELECT
  substr(md5('up_' || qa.account_id), 1, 12),
  qa.account_id,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM dream.teacher_profiles tp
      WHERE tp.account_id = qa.account_id AND tp.deleted_at IS NULL AND tp.status <> 'RESIGNED'
    ) THEN 'en-US'
    ELSE 'zh-CN'
  END,
  'Asia/Shanghai',
  NOW(),
  NOW(),
  NOW()
FROM qualified_accounts qa
ON CONFLICT (account_id) DO UPDATE SET
  parent_browse_unlocked_at = COALESCE(dream.user_preferences.parent_browse_unlocked_at, NOW()),
  updated_at = NOW();
