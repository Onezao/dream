-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v012: M3B - Attendance, Leave, Reschedule & Substitution Scheduling

-- ============================================================
-- 1. Teacher leave requests & active slot mutual-exclusion guard
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.teacher_leave_requests (
  id VARCHAR(12) PRIMARY KEY,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  lesson_date DATE NOT NULL,
  source_type VARCHAR(24) NOT NULL CHECK (source_type IN ('TEACHER_SELF', 'MONITOR_PROXY', 'ONE_STEP_ARCHIVE')),
  status VARCHAR(24) NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED_BY_RESUME', 'CLOSED')),
  reason VARCHAR(200) NOT NULL,
  slot_starts_json JSONB NOT NULL,
  affected_timeslot_ids_json JSONB NOT NULL,
  handoff_snapshot_json JSONB NULL,
  created_by VARCHAR(12) NOT NULL,
  created_role VARCHAR(16) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_leave_req_teacher_date
  ON dream.teacher_leave_requests (teacher_id, lesson_date, status);

-- Prevent concurrent self-leave & proxy-leave from creating two ACTIVE leave requests on the same timeslot
CREATE TABLE IF NOT EXISTS dream.teacher_leave_slots (
  id VARCHAR(12) PRIMARY KEY,
  leave_request_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_leave_requests(id),
  timeslot_id VARCHAR(12) NOT NULL REFERENCES dream.timeslots(id),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_leave_slots_active_ts
  ON dream.teacher_leave_slots (timeslot_id)
  WHERE is_active = TRUE;

-- ============================================================
-- 2. Substitution tickets (dream.substitution_tickets)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.substitution_tickets (
  id VARCHAR(12) PRIMARY KEY,
  timeslot_id VARCHAR(12) NOT NULL REFERENCES dream.timeslots(id),
  leave_request_id VARCHAR(12) NULL REFERENCES dream.teacher_leave_requests(id),
  slot_kind VARCHAR(12) NOT NULL CHECK (slot_kind IN ('ONE_ON_ONE', 'GROUP')),
  original_teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  substitute_teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  status VARCHAR(24) NOT NULL CHECK (status IN ('PENDING_ASSIGN', 'ASSIGNED', 'FULFILLED', 'CANCELLED')),
  attribution VARCHAR(24) NULL CHECK (attribution IS NULL OR attribution IN ('TEACHER_REASON', 'ADMIN_ADJUST')),
  cancel_code VARCHAR(32) NULL CHECK (cancel_code IS NULL OR cancel_code IN (
    'TEACHER_RESUMED', 'ADMIN_ADJUST_REVOKE', 'RETURNED_OR_MOVED',
    'SUBSTITUTE_ABSENT', 'TIMEOUT_RELEASE', 'CLASS_DISSOLVED', 'ANOMALY_REFUND'
  )),
  is_under_3h BOOLEAN NOT NULL DEFAULT FALSE,
  is_cross_group_rescue BOOLEAN NOT NULL DEFAULT FALSE,
  is_cross_high_tier BOOLEAN NOT NULL DEFAULT FALSE,
  cancel_reason VARCHAR(200) NULL,
  handled_by VARCHAR(12) NULL,
  handled_by_name VARCHAR(64) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_sub_ticket_assign_attr CHECK (
    (status = 'ASSIGNED' AND substitute_teacher_id IS NOT NULL AND attribution IS NOT NULL)
    OR status <> 'ASSIGNED'
  )
);

-- Ensure at most 1 active ticket per timeslot at DB level
CREATE UNIQUE INDEX IF NOT EXISTS uq_sub_tickets_timeslot_active
  ON dream.substitution_tickets (timeslot_id)
  WHERE status IN ('PENDING_ASSIGN', 'ASSIGNED');

CREATE INDEX IF NOT EXISTS idx_sub_tickets_pending
  ON dream.substitution_tickets (status, created_at DESC)
  WHERE status = 'PENDING_ASSIGN';

-- ============================================================
-- 3. Attendance anomalies (dream.attendance_anomalies)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.attendance_anomalies (
  id VARCHAR(12) PRIMARY KEY,
  record_domain VARCHAR(16) NOT NULL CHECK (record_domain IN ('TEACHER', 'STUDENT')),
  teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  timeslot_id VARCHAR(12) NOT NULL REFERENCES dream.timeslots(id),
  slot_kind VARCHAR(12) NOT NULL CHECK (slot_kind IN ('ONE_ON_ONE', 'GROUP')),
  anomaly_type VARCHAR(32) NOT NULL CHECK (anomaly_type IN (
    'TEACHER_LEAVE', 'IRREGULAR_DIRECT_SUB', 'TEACHER_ABSENT',
    'TEACHER_LATE', 'TEACHER_EARLY_LEAVE', 'ANOMALY_REFUND_TEACHER',
    'STUDENT_UNDER_3H_CHANGE', 'STUDENT_SAME_DAY_LEAVE', 'STUDENT_ABSENT'
  )),
  time_window_bucket VARCHAR(16) NOT NULL CHECK (time_window_bucket IN ('UNDER_3H', 'H3_TO_24H', 'OVER_24H')),
  hours_before_start NUMERIC(8,2) NOT NULL,
  is_irregular_counted BOOLEAN NOT NULL DEFAULT FALSE,
  week_start_date DATE NOT NULL,
  source_role VARCHAR(16) NOT NULL,
  operator_id VARCHAR(12) NOT NULL,
  reason VARCHAR(200) NOT NULL,
  disposition_result VARCHAR(64) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_anomaly_domain_irregular CHECK (record_domain <> 'STUDENT' OR is_irregular_counted = FALSE),
  CONSTRAINT chk_anomaly_actor CHECK (
    (record_domain = 'TEACHER' AND teacher_id IS NOT NULL)
    OR (record_domain = 'STUDENT' AND student_profile_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_attendance_anomalies_teacher_week
  ON dream.attendance_anomalies (teacher_id, week_start_date, status);

CREATE INDEX IF NOT EXISTS idx_attendance_anomalies_student_recent
  ON dream.attendance_anomalies (student_profile_id, created_at DESC)
  WHERE record_domain = 'STUDENT';

-- ============================================================
-- 4. Operation records (dream.operation_records - append-only)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.operation_records (
  id VARCHAR(12) PRIMARY KEY,
  operator_id VARCHAR(12) NOT NULL,
  operator_name VARCHAR(64) NOT NULL,
  operator_role VARCHAR(16) NOT NULL,
  action_type VARCHAR(32) NOT NULL,
  target_summary VARCHAR(200) NOT NULL,
  detail_summary VARCHAR(400) NOT NULL,
  responsible_teacher_id VARCHAR(12) NULL,
  is_under_3h BOOLEAN NOT NULL DEFAULT FALSE,
  is_cross_group_rescue BOOLEAN NOT NULL DEFAULT FALSE,
  orig_owner_name VARCHAR(64) NULL,
  reason VARCHAR(200) NULL,
  context_json JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_operation_records_operator_created
  ON dream.operation_records (operator_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_operation_records_created
  ON dream.operation_records (created_at DESC);

-- ============================================================
-- 5. Shared entity state logs (preserve compatibility with v010)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.entity_state_logs (
  id VARCHAR(12) PRIMARY KEY,
  entity_type VARCHAR(24) NOT NULL,
  entity_id VARCHAR(12) NOT NULL,
  from_status VARCHAR(24) DEFAULT NULL,
  to_status VARCHAR(24) NOT NULL,
  actor_account_id VARCHAR(12) DEFAULT NULL,
  reason VARCHAR(200) DEFAULT NULL,
  context_json JSONB DEFAULT NULL,
  trace_id VARCHAR(64) DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_entity_state_logs_entity
  ON dream.entity_state_logs (entity_type, entity_id, created_at ASC, id ASC);
