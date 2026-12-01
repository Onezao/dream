-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v006: Shared Foundations - System Configs & Audit Logs Keyset Index
-- Scope: Create dream.system_configs, seed immutable 4-week anchor & P0 mutable configs, and add audit_logs ascending keyset index

-- 1. 动态运营参数与不可变基准锚点表
CREATE TABLE IF NOT EXISTS dream.system_configs (
    id VARCHAR(12) PRIMARY KEY,
    config_key VARCHAR(64) NOT NULL,
    value_json JSONB NOT NULL,
    description VARCHAR(255) NOT NULL DEFAULT '',
    is_editable BOOLEAN NOT NULL DEFAULT FALSE,
    is_locked_immutable BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_global_4week_anchor_monday CHECK (
        config_key <> 'global_4week_anchor_monday'
        OR (
            jsonb_typeof(value_json) = 'string'
            AND (value_json #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$'
            AND EXTRACT(ISODOW FROM ((value_json #>> '{}')::date)) = 1
        )
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_system_configs_key
ON dream.system_configs (config_key)
WHERE deleted_at IS NULL;

-- 2. audit_logs 升序 Keyset 增量检索索引 (Pattern D)
CREATE INDEX IF NOT EXISTS idx_audit_logs_keyset_asc
ON dream.audit_logs (created_at ASC, id ASC);

-- 3. 种子数据：不可变 4 周轮次基准周一锚点 + P0 Top 5 动态运营参数 (幂等写入)
INSERT INTO dream.system_configs (
    id,
    config_key,
    value_json,
    description,
    is_editable,
    is_locked_immutable
)
VALUES
    (
        'cfg_anchor01',
        'global_4week_anchor_monday',
        '"2026-01-05"'::jsonb,
        'Global 4-week cycle anchor Monday (UTC+8, immutable)',
        FALSE,
        TRUE
    ),
    (
        'cfg_p0_tbw01',
        'temp_booking_window_days',
        '{"minDays": 1, "maxDays": 7}'::jsonb,
        'Temporary class booking window in days (minDays..maxDays)',
        TRUE,
        FALSE
    ),
    (
        'cfg_p0_plc01',
        'parent_leave_cutoff_hours',
        '24'::jsonb,
        'Parent self-service leave cutoff hours before class start',
        TRUE,
        FALSE
    ),
    (
        'cfg_p0_prc01',
        'parent_reschedule_cutoff_hours',
        '3'::jsonb,
        'Parent self-service reschedule and substitute cutoff hours before class start',
        TRUE,
        FALSE
    ),
    (
        'cfg_p0_aro01',
        'auto_renewal_overdue_cancel_hours',
        '24'::jsonb,
        'Hours before next cycle first class when unpaid auto-renewal orders are cancelled',
        TRUE,
        FALSE
    ),
    (
        'cfg_p0_taa01',
        'teacher_anomaly_alert_threshold',
        '{"rollingDays": 30, "ratioLimit": 0.125, "countLimit": 4}'::jsonb,
        'Teacher 30-day attendance anomaly alert threshold (ratioLimit or countLimit)',
        TRUE,
        FALSE
    )
ON CONFLICT DO NOTHING;
