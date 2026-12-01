-- ============================================================
-- migration_v014_m5_settlement_and_reconciliation.sql
-- M5: Daily Close Lessons, Anomaly Refund, Weekly Transfer Collection,
--     Resignation Handover, and Teacher Weekly Salary Settlement.
-- ============================================================

-- ============================================================
-- 1. 周转账单 & 离职移交单主表 (dream.transfer_orders)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.transfer_orders (
  id VARCHAR(12) PRIMARY KEY,
  order_no VARCHAR(24) NOT NULL UNIQUE,
  order_type VARCHAR(24) NOT NULL CHECK (order_type IN ('WEEKLY', 'RESIGNATION_HANDOVER')),
  holder_account_id VARCHAR(12) NOT NULL,
  week_start_date DATE NULL,
  week_end_date DATE NULL,
  status VARCHAR(24) NOT NULL CHECK (
    status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM', 'COMPLETED_DEPOSITED', 'VOIDED')
  ),
  total_points INT NOT NULL DEFAULT 0 CHECK (total_points >= 0),
  pre_pooled_points INT NOT NULL DEFAULT 0 CHECK (pre_pooled_points >= 0),
  cash_due_points INT NOT NULL DEFAULT 0 CHECK (cash_due_points >= 0),
  total_slot_count INT NOT NULL DEFAULT 0,
  proof_file_keys_json JSONB NULL,
  proxy_submitted_by VARCHAR(12) NULL,
  proxy_note VARCHAR(200) NULL,
  reject_reason VARCHAR(200) NULL,
  void_reason VARCHAR(200) NULL,
  approved_by VARCHAR(12) NULL,
  approved_at TIMESTAMPTZ NULL,
  due_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE dream.timeslots
  ADD COLUMN IF NOT EXISTS handover_transfer_order_id VARCHAR(12) NULL REFERENCES dream.transfer_orders(id);

CREATE INDEX IF NOT EXISTS idx_transfer_orders_holder_status
  ON dream.transfer_orders (holder_account_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transfer_orders_week
  ON dream.transfer_orders (week_start_date, order_type, status);

-- ============================================================
-- 2. 周转账单打包明细表 (dream.transfer_order_items)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.transfer_order_items (
  id VARCHAR(12) PRIMARY KEY,
  transfer_order_id VARCHAR(12) NOT NULL REFERENCES dream.transfer_orders(id),
  timeslot_id VARCHAR(12) NOT NULL REFERENCES dream.timeslots(id),
  is_active_binding BOOLEAN NOT NULL DEFAULT TRUE,
  released_reason VARCHAR(32) NULL,
  released_at TIMESTAMPTZ NULL,
  pool_source_tag VARCHAR(24) NOT NULL CHECK (
    pool_source_tag IN ('MONITOR_COLLECTED_DUE', 'PRE_POOLED_RECONCILE')
  ),
  source_ref_no VARCHAR(32) NULL,
  slot_kind VARCHAR(16) NOT NULL CHECK (slot_kind IN ('ONE_ON_ONE', 'GROUP')),
  student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  class_id VARCHAR(12) NULL REFERENCES dream.classes(id),
  teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  lesson_date DATE NULL,
  points_snapshot INT NOT NULL CHECK (points_snapshot > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_transfer_order_items_active_ts
  ON dream.transfer_order_items (timeslot_id)
  WHERE is_active_binding = TRUE;

CREATE INDEX IF NOT EXISTS idx_transfer_order_items_order
  ON dream.transfer_order_items (transfer_order_id, is_active_binding);

-- ============================================================
-- 3. 老师周课酬单主表 (dream.teacher_salary_reports)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.teacher_salary_reports (
  id VARCHAR(12) PRIMARY KEY,
  report_no VARCHAR(24) NOT NULL UNIQUE,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  iso_week_code VARCHAR(16) NOT NULL,
  week_start_date DATE NOT NULL,
  week_end_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('DRAFT_REVIEW', 'READY_TO_PAY', 'PAID')),
  one_on_one_regular_count INT NOT NULL DEFAULT 0,
  sub_cover_count INT NOT NULL DEFAULT 0,
  sub_1v1_count INT NOT NULL DEFAULT 0,
  sub_group_count INT NOT NULL DEFAULT 0,
  group_regular_count INT NOT NULL DEFAULT 0,
  extra_prep_fee_count INT NOT NULL DEFAULT 0,
  actual_attendance_total_count INT NOT NULL DEFAULT 0,
  adjustment_net_count INT NOT NULL DEFAULT 0,
  payout_settlement_total_count INT NOT NULL DEFAULT 0,
  has_irregular_warning BOOLEAN NOT NULL DEFAULT FALSE,
  manual_1v1_rate_points INT NULL CHECK (manual_1v1_rate_points IS NULL OR manual_1v1_rate_points > 0),
  manual_group_rate_points INT NULL CHECK (manual_group_rate_points IS NULL OR manual_group_rate_points > 0),
  trial_total_points INT NULL,
  proof_file_key VARCHAR(256) NULL,
  payout_note VARCHAR(300) NULL,
  warning_message VARCHAR(300) NULL,
  paid_by VARCHAR(12) NULL,
  paid_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (teacher_id, week_start_date)
);

CREATE INDEX IF NOT EXISTS idx_teacher_salary_reports_week_status
  ON dream.teacher_salary_reports (week_start_date, status);

-- ============================================================
-- 4. 老师周课酬单课次明细表 (dream.teacher_salary_items)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.teacher_salary_items (
  id VARCHAR(12) PRIMARY KEY,
  salary_report_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_salary_reports(id),
  timeslot_id VARCHAR(12) NOT NULL UNIQUE REFERENCES dream.timeslots(id),
  slot_kind VARCHAR(16) NOT NULL CHECK (slot_kind IN ('ONE_ON_ONE', 'GROUP')),
  is_substitute BOOLEAN NOT NULL DEFAULT FALSE,
  original_teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  has_extra_prep_fee BOOLEAN NOT NULL DEFAULT FALSE,
  student_english_name VARCHAR(64) NULL,
  class_name VARCHAR(64) NULL,
  lesson_date DATE NOT NULL,
  slot_start_at TIME NOT NULL,
  slot_end_at TIME NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_salary_items_report
  ON dream.teacher_salary_items (salary_report_id);

-- ============================================================
-- 5. 老师周课酬差额调整项表 (dream.salary_adjustments)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.salary_adjustments (
  id VARCHAR(12) PRIMARY KEY,
  salary_report_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_salary_reports(id),
  adjustment_category VARCHAR(12) NOT NULL CHECK (adjustment_category IN ('1V1', 'GROUP')),
  delta_count INT NOT NULL CHECK (delta_count != 0),
  reason VARCHAR(200) NOT NULL,
  approval_ref VARCHAR(64) NULL,
  created_by VARCHAR(12) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_salary_adjustments_report
  ON dream.salary_adjustments (salary_report_id, created_at ASC);
