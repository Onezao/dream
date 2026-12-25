-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v021: M2A / M3D / M3A - 1v1 Manual Pre-Schedule Hold & Mode-1 Hybrid Batch Isolation

BEGIN;

-- 1. Extend dream.course_orders for PRE_SCHEDULED source, pre_schedule_kind & idempotency_key
ALTER TABLE dream.course_orders
  ADD COLUMN IF NOT EXISTS pre_schedule_kind VARCHAR(8) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(64) DEFAULT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_course_orders_idempotency
  ON dream.course_orders (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE dream.course_orders
  DROP CONSTRAINT IF EXISTS chk_course_orders_source;
ALTER TABLE dream.course_orders
  ADD CONSTRAINT chk_course_orders_source
  CHECK (source IN ('MANUAL', 'AUTO_RENEWAL', 'QUICK_BOOKING', 'PRE_SCHEDULED'));

ALTER TABLE dream.course_orders
  DROP CONSTRAINT IF EXISTS chk_course_orders_pre_schedule_kind;
ALTER TABLE dream.course_orders
  ADD CONSTRAINT chk_course_orders_pre_schedule_kind
  CHECK (
    (source = 'PRE_SCHEDULED'
      AND order_kind = 'ONE_ON_ONE'
      AND pre_schedule_kind IN ('FIXED', 'TEMP')
      AND intended_teacher_profile_id IS NOT NULL
      AND overdue_cancel_at IS NOT NULL)
    OR (source <> 'PRE_SCHEDULED' AND pre_schedule_kind IS NULL)
  );

ALTER TABLE dream.course_orders
  DROP CONSTRAINT IF EXISTS chk_auto_renewal_overdue;
ALTER TABLE dream.course_orders
  ADD CONSTRAINT chk_auto_renewal_overdue
  CHECK (source NOT IN ('AUTO_RENEWAL', 'PRE_SCHEDULED') OR overdue_cancel_at IS NOT NULL);

COMMENT ON COLUMN dream.course_orders.pre_schedule_kind IS
  '1v1 manual pre-schedule kind when source=PRE_SCHEDULED: FIXED | TEMP; NULL otherwise';

-- 2. Extend dream.teacher_slot_occupancies for PRE_SCHEDULE_HOLD
ALTER TABLE dream.teacher_slot_occupancies
  DROP CONSTRAINT IF EXISTS teacher_slot_occupancies_occupancy_kind_check;
ALTER TABLE dream.teacher_slot_occupancies
  DROP CONSTRAINT IF EXISTS chk_occupancy_kind;
ALTER TABLE dream.teacher_slot_occupancies
  ADD CONSTRAINT chk_occupancy_kind
  CHECK (occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER', 'RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD'));

ALTER TABLE dream.teacher_slot_occupancies
  DROP CONSTRAINT IF EXISTS chk_occupancy_ref;
ALTER TABLE dream.teacher_slot_occupancies
  ADD CONSTRAINT chk_occupancy_ref CHECK (
    (occupancy_kind = 'RENEWAL_HOLD'
      AND renewal_order_id IS NOT NULL
      AND timeslot_id IS NULL
      AND ((hold_student_profile_id IS NOT NULL)::int + (hold_class_id IS NOT NULL)::int) = 1)
    OR (occupancy_kind = 'PRE_SCHEDULE_HOLD'
      AND renewal_order_id IS NOT NULL
      AND timeslot_id IS NULL
      AND hold_student_profile_id IS NOT NULL
      AND hold_class_id IS NULL)
    OR (occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER')
      AND timeslot_id IS NOT NULL
      AND renewal_order_id IS NULL
      AND hold_student_profile_id IS NULL
      AND hold_class_id IS NULL)
  );

COMMENT ON COLUMN dream.teacher_slot_occupancies.renewal_order_id IS
  'Owning PENDING_CONFIRM course_orders.id for RENEWAL_HOLD or PRE_SCHEDULE_HOLD occupancies';

DROP INDEX IF EXISTS dream.idx_occupancies_renewal_order;
CREATE INDEX idx_occupancies_renewal_order
  ON dream.teacher_slot_occupancies (renewal_order_id)
  WHERE occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD');

DROP INDEX IF EXISTS dream.idx_occupancies_hold_student;
CREATE INDEX idx_occupancies_hold_student
  ON dream.teacher_slot_occupancies (hold_student_profile_id, lesson_date)
  WHERE occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD');

-- 3. Link hybrid Mode-1 batches to companion PRE_SCHEDULED order
ALTER TABLE dream.schedule_batch_tasks
  ADD COLUMN IF NOT EXISTS pre_scheduled_order_id VARCHAR(12) NULL REFERENCES dream.course_orders(id);

CREATE INDEX IF NOT EXISTS idx_schedule_batch_pre_order
  ON dream.schedule_batch_tasks (pre_scheduled_order_id)
  WHERE pre_scheduled_order_id IS NOT NULL;

COMMIT;
