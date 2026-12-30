-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v025: Allow student_profiles.age = 0 (optional/secret age default)
-- Scope: Relax chk_student_age CHECK constraint from (1..99) to (0..99) and set column default to 0.

BEGIN;

ALTER TABLE dream.student_profiles
  DROP CONSTRAINT IF EXISTS chk_student_age;

ALTER TABLE dream.student_profiles
  ADD CONSTRAINT chk_student_age CHECK (age >= 0 AND age <= 99);

ALTER TABLE dream.student_profiles
  ALTER COLUMN age SET DEFAULT 0;

COMMIT;
