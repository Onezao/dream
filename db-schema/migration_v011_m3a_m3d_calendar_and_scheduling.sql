-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v011: M3A & M3D - Calendar Grid, Slot Overrides, Teacher Slot Occupancies & Scheduling Batch Tasks

-- ============================================================
-- 1. Extend dream.timeslots with scheduling & attendance columns
-- ============================================================
ALTER TABLE dream.timeslots
  ADD COLUMN IF NOT EXISTS lesson_date DATE NULL,
  ADD COLUMN IF NOT EXISTS slot_start_at TIME NULL,
  ADD COLUMN IF NOT EXISTS slot_end_at TIME NULL,
  ADD COLUMN IF NOT EXISTS lesson_start_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS lesson_end_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS original_teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  ADD COLUMN IF NOT EXISTS current_teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  ADD COLUMN IF NOT EXISTS actual_student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  ADD COLUMN IF NOT EXISTS leave_state VARCHAR(24) NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS schedule_batch_id VARCHAR(12) NULL,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS transfer_note VARCHAR(200) NULL;

ALTER TABLE dream.timeslots
  DROP CONSTRAINT IF EXISTS chk_timeslots_time_order;
ALTER TABLE dream.timeslots
  ADD CONSTRAINT chk_timeslots_time_order
  CHECK (lesson_start_at IS NULL OR (lesson_end_at IS NOT NULL AND lesson_end_at > lesson_start_at));

CREATE INDEX IF NOT EXISTS idx_timeslots_teacher_date_active
  ON dream.timeslots (current_teacher_id, lesson_date, slot_start_at)
  WHERE status IN ('SCHEDULED', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_timeslots_orig_teacher_date_active
  ON dream.timeslots (original_teacher_id, lesson_date, slot_start_at)
  WHERE status IN ('SCHEDULED', 'COMPLETED');

CREATE UNIQUE INDEX IF NOT EXISTS idx_timeslots_student_1v1_unique
  ON dream.timeslots (actual_student_profile_id, lesson_date, slot_start_at)
  WHERE slot_kind = 'ONE_ON_ONE' AND status = 'SCHEDULED';

CREATE INDEX IF NOT EXISTS idx_timeslots_actual_student_date
  ON dream.timeslots (actual_student_profile_id, lesson_date, slot_start_at)
  WHERE status IN ('SCHEDULED', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_timeslots_class_date
  ON dream.timeslots (class_id, lesson_date, slot_start_at)
  WHERE slot_kind = 'GROUP' AND status IN ('SCHEDULED', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_timeslots_unscheduled_fifo
  ON dream.timeslots (student_profile_id, price_tier_points, created_at)
  WHERE status = 'UNSCHEDULED' AND slot_kind = 'ONE_ON_ONE';

CREATE INDEX IF NOT EXISTS idx_timeslots_emergency_rescue
  ON dream.timeslots (lesson_start_at, status, leave_state)
  WHERE status = 'SCHEDULED';

-- ============================================================
-- 2. Create dream.teacher_slot_occupancies (strict 30m grain)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.teacher_slot_occupancies (
  id VARCHAR(12) PRIMARY KEY,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  lesson_date DATE NOT NULL,
  slot_start_at TIME NOT NULL,
  slot_end_at TIME NOT NULL,
  lesson_start_at TIMESTAMPTZ NOT NULL,
  lesson_end_at TIMESTAMPTZ NOT NULL,
  occupancy_kind VARCHAR(24) NOT NULL CHECK (
    occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER', 'RENEWAL_HOLD')
  ),
  timeslot_id VARCHAR(12) NULL REFERENCES dream.timeslots(id),
  renewal_order_id VARCHAR(12) NULL REFERENCES dream.course_orders(id),
  hold_student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  hold_class_id VARCHAR(12) NULL REFERENCES dream.classes(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_teacher_slot_occupancy UNIQUE (teacher_id, lesson_date, slot_start_at),
  CONSTRAINT chk_occupancy_30m_grain CHECK (lesson_end_at = lesson_start_at + INTERVAL '30 minutes'),
  CONSTRAINT chk_occupancy_ref CHECK (
    (occupancy_kind = 'RENEWAL_HOLD'
      AND renewal_order_id IS NOT NULL
      AND timeslot_id IS NULL
      AND ((hold_student_profile_id IS NOT NULL)::int + (hold_class_id IS NOT NULL)::int) = 1)
    OR (occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER')
      AND timeslot_id IS NOT NULL
      AND renewal_order_id IS NULL
      AND hold_student_profile_id IS NULL
      AND hold_class_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_occupancies_renewal_order
  ON dream.teacher_slot_occupancies (renewal_order_id)
  WHERE occupancy_kind = 'RENEWAL_HOLD';

CREATE INDEX IF NOT EXISTS idx_occupancies_hold_student
  ON dream.teacher_slot_occupancies (hold_student_profile_id, lesson_date)
  WHERE occupancy_kind = 'RENEWAL_HOLD';

CREATE INDEX IF NOT EXISTS idx_occupancies_timeslot
  ON dream.teacher_slot_occupancies (timeslot_id)
  WHERE timeslot_id IS NOT NULL;

-- ============================================================
-- 3. Create dream.slot_overrides (3-state teacher availability)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.slot_overrides (
  id VARCHAR(12) PRIMARY KEY,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  lesson_date DATE NOT NULL,
  slot_start_at TIME NOT NULL,
  slot_end_at TIME NOT NULL,
  lesson_start_at TIMESTAMPTZ NOT NULL,
  lesson_end_at TIMESTAMPTZ NOT NULL,
  override_type VARCHAR(24) NOT NULL CHECK (
    override_type IN ('TEMP_OPEN', 'LOCKED_UNAVAILABLE', 'LEAVE_UNAVAILABLE')
  ),
  source_before VARCHAR(16) NULL CHECK (source_before IN ('TEMPLATE', 'TEMP_OPEN')),
  reason VARCHAR(200) NULL,
  created_by VARCHAR(12) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (teacher_id, lesson_date, slot_start_at),
  CONSTRAINT chk_slot_override_30m_grain CHECK (lesson_end_at = lesson_start_at + INTERVAL '30 minutes')
);

CREATE INDEX IF NOT EXISTS idx_slot_overrides_cleanup_date
  ON dream.slot_overrides (lesson_date);

-- ============================================================
-- 3a. DB-level UTC+8 consistency & sub-cover constraint triggers
-- ============================================================
CREATE OR REPLACE FUNCTION dream.fn_assert_utc8_slot_columns() RETURNS trigger AS $$
BEGIN
  IF NEW.lesson_start_at IS NOT NULL THEN
    IF NEW.lesson_date IS NULL OR NEW.slot_start_at IS NULL OR NEW.slot_end_at IS NULL
       OR NEW.lesson_end_at IS NULL
       OR ((NEW.lesson_date + NEW.slot_start_at) AT TIME ZONE 'Asia/Shanghai') <> NEW.lesson_start_at
       OR ((NEW.lesson_date + NEW.slot_end_at) AT TIME ZONE 'Asia/Shanghai') <> NEW.lesson_end_at THEN
      RAISE EXCEPTION 'Derived UTC+8 date/time columns mismatch authoritative lesson_start_at/lesson_end_at'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_timeslots_utc8_consistency ON dream.timeslots;
CREATE TRIGGER trg_timeslots_utc8_consistency
  BEFORE INSERT OR UPDATE ON dream.timeslots
  FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_utc8_slot_columns();

DROP TRIGGER IF EXISTS trg_occupancies_utc8_consistency ON dream.teacher_slot_occupancies;
CREATE TRIGGER trg_occupancies_utc8_consistency
  BEFORE INSERT OR UPDATE ON dream.teacher_slot_occupancies
  FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_utc8_slot_columns();

DROP TRIGGER IF EXISTS trg_overrides_utc8_consistency ON dream.slot_overrides;
CREATE TRIGGER trg_overrides_utc8_consistency
  BEFORE INSERT OR UPDATE ON dream.slot_overrides
  FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_utc8_slot_columns();

CREATE OR REPLACE FUNCTION dream.fn_assert_sub_cover_consistency() RETURNS trigger AS $$
DECLARE v_ts_id VARCHAR(12);
DECLARE v_orig VARCHAR(12);
DECLARE v_curr VARCHAR(12);
DECLARE v_status VARCHAR(16);
DECLARE v_sub_count INT;
DECLARE v_match_count INT;
BEGIN
  IF TG_TABLE_NAME = 'timeslots' THEN
    IF TG_OP = 'DELETE' THEN
      v_ts_id := OLD.id;
    ELSE
      v_ts_id := NEW.id;
    END IF;
  ELSE
    IF TG_OP = 'DELETE' THEN
      v_ts_id := OLD.timeslot_id;
    ELSE
      v_ts_id := NEW.timeslot_id;
    END IF;
  END IF;
  SELECT id, original_teacher_id, current_teacher_id, status
    INTO v_ts_id, v_orig, v_curr, v_status
    FROM dream.timeslots WHERE id = v_ts_id;
  IF NOT FOUND OR v_status <> 'SCHEDULED' THEN RETURN NULL; END IF;
  SELECT COUNT(*), COUNT(*) FILTER (WHERE teacher_id = v_curr)
    INTO v_sub_count, v_match_count
    FROM dream.teacher_slot_occupancies
   WHERE timeslot_id = v_ts_id AND occupancy_kind = 'LESSON_SUB_COVER';
  IF v_curr IS DISTINCT FROM v_orig THEN
    IF v_sub_count = 0 OR v_match_count <> v_sub_count THEN
      RAISE EXCEPTION 'LESSON_SUB_COVER teacher mismatch with timeslots.current_teacher_id' USING ERRCODE = '23514';
    END IF;
  ELSIF v_sub_count > 0 THEN
    RAISE EXCEPTION 'Orphan LESSON_SUB_COVER occupancy while current_teacher_id == original_teacher_id' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ts_sub_cover_consistency ON dream.timeslots;
CREATE CONSTRAINT TRIGGER trg_ts_sub_cover_consistency
  AFTER INSERT OR UPDATE OF current_teacher_id, original_teacher_id, status ON dream.timeslots
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_sub_cover_consistency();

DROP TRIGGER IF EXISTS trg_occ_sub_cover_consistency ON dream.teacher_slot_occupancies;
CREATE CONSTRAINT TRIGGER trg_occ_sub_cover_consistency
  AFTER INSERT OR UPDATE OR DELETE ON dream.teacher_slot_occupancies
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_sub_cover_consistency();

-- ============================================================
-- 4. Create dream.schedule_batch_tasks (idempotent batch log)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.schedule_batch_tasks (
  id VARCHAR(12) PRIMARY KEY,
  idempotency_key VARCHAR(64) NULL,
  batch_mode VARCHAR(24) NOT NULL CHECK (
    batch_mode IN ('TEMP_1V1', 'FIXED_4W', 'GROUP_4W', 'GROUP_MAKEUP', 'QUICK_BOOK_ORDER')
  ),
  operator_id VARCHAR(12) NOT NULL,
  operator_role VARCHAR(16) NOT NULL,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  class_id VARCHAR(12) NULL REFERENCES dream.classes(id),
  price_tier_points INT NULL,
  scheduled_count INT NOT NULL,
  remaining_unscheduled_count INT NOT NULL DEFAULT 0,
  replaced_renewal_order_id VARCHAR(12) NULL REFERENCES dream.course_orders(id),
  slot_snapshots_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_schedule_batch_idempotency
  ON dream.schedule_batch_tasks (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_schedule_batch_tasks_teacher
  ON dream.schedule_batch_tasks (teacher_id, created_at DESC);
