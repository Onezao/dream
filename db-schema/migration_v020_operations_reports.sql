-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v020: Operations Reports read model (derived, report-owned)

-- 1. 业务表索引（报表只读聚合用；CONCURRENTLY 不可在事务块内执行）
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_timeslots_report_date_status
  ON dream.timeslots (lesson_date, status);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_timeslots_report_asset_pool
  ON dream.timeslots (status, slot_kind)
  INCLUDE (holder_account_id, student_profile_id, class_id, total_points)
  WHERE status IN ('UNSCHEDULED', 'SCHEDULED');

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_attendance_anomalies_timeslot
  ON dream.attendance_anomalies (timeslot_id, status);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_entity_state_logs_order_paid_created
  ON dream.entity_state_logs (created_at, id)
  WHERE entity_type = 'COURSE_ORDER' AND to_status = 'PAID';

BEGIN;

-- 2. 周期发布闸门
CREATE TABLE IF NOT EXISTS dream.report_periods (
  id VARCHAR(12) PRIMARY KEY,
  period_type VARCHAR(10) NOT NULL CHECK (period_type IN ('DAY', 'WEEK', 'CYCLE', 'SNAPSHOT')),
  period_key VARCHAR(16) NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PUBLISHED', 'FAILED')),
  published_run_id VARCHAR(12) NULL,
  published_run_started_at TIMESTAMPTZ NULL,
  dict_version SMALLINT NOT NULL DEFAULT 1,
  as_of_occurrence_at TIMESTAMPTZ NULL,
  as_of_settlement_at TIMESTAMPTZ NULL,
  as_of_snapshot_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_report_periods_key UNIQUE (period_type, period_key),
  CONSTRAINT chk_report_periods_bounds CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_report_periods_type_start
  ON dream.report_periods (period_type, period_start DESC);

-- 3. 指标事实（唯一键同时作为读路径的周期前缀索引）
CREATE TABLE IF NOT EXISTS dream.report_metric_facts (
  id VARCHAR(12) PRIMARY KEY,
  period_type VARCHAR(10) NOT NULL,
  period_key VARCHAR(16) NOT NULL,
  run_id VARCHAR(12) NOT NULL,
  domain VARCHAR(12) NOT NULL CHECK (domain IN ('LESSON', 'STUDENT', 'TEACHER', 'CLASS', 'FINANCE')),
  scope_type VARCHAR(16) NOT NULL CHECK (scope_type IN ('PLATFORM', 'HOLDER', 'TEACHER_CURRENT', 'TEACHER_ORIGINAL', 'CLASS')),
  scope_id VARCHAR(12) NOT NULL DEFAULT '',
  metric_key VARCHAR(48) NOT NULL,
  value_num BIGINT NULL,
  value_json JSONB NULL,
  as_of_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_report_metric_facts_key UNIQUE (period_type, period_key, run_id, domain, scope_type, scope_id, metric_key),
  CONSTRAINT chk_report_metric_facts_value CHECK (value_num IS NOT NULL OR value_json IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_report_metric_facts_run
  ON dream.report_metric_facts (run_id);

-- 4. 跑批断点台账
CREATE TABLE IF NOT EXISTS dream.report_job_steps (
  id VARCHAR(12) PRIMARY KEY,
  job_key VARCHAR(48) NOT NULL,
  logical_date DATE NOT NULL,
  run_id VARCHAR(12) NOT NULL,
  run_started_at TIMESTAMPTZ NOT NULL,
  step_key VARCHAR(96) NOT NULL,
  step_order INTEGER NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'DONE', 'FAILED', 'DEFERRED', 'SKIPPED')),
  attempt SMALLINT NOT NULL DEFAULT 0,
  lease_until TIMESTAMPTZ NULL,
  started_at TIMESTAMPTZ NULL,
  finished_at TIMESTAMPTZ NULL,
  rows_written INTEGER NULL,
  error_code VARCHAR(64) NULL,
  error_message VARCHAR(300) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_report_job_steps_run_step UNIQUE (run_id, step_key),
  CONSTRAINT uq_report_job_steps_job_step UNIQUE (job_key, logical_date, step_key)
);

CREATE INDEX IF NOT EXISTS idx_report_job_steps_job_date
  ON dream.report_job_steps (job_key, logical_date, step_order);

-- 5. 种子数据：产能报表启用起始日期（幂等写入）
INSERT INTO dream.system_configs (
    id,
    config_key,
    value_json,
    description,
    is_editable,
    is_locked_immutable
)
VALUES (
    'cfg_rpt_ce01',
    'report_capacity_enabled_from',
    to_jsonb(to_char((NOW() AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD')),
    'Operations reports capacity enabled start date (UTC+8, YYYY-MM-DD)',
    FALSE,
    FALSE
)
ON CONFLICT DO NOTHING;

COMMIT;
