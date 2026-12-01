-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v007: Module 1A - Student Profile Lifecycle, Status Logs & Claim Guards
-- Scope: Upgrade dream.student_profiles with M1A lifecycle/trial/note/schedule fields & constraints,
--        create dream.student_profile_status_logs (append-only), and create dream.student_claim_guards.

-- 1. 升级 dream.student_profiles 主表（兼容现有字段并补齐 M1A 闭环字段）
ALTER TABLE dream.student_profiles
    ADD COLUMN IF NOT EXISTS nickname_suffix VARCHAR(2) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS archive_reason_type VARCHAR(24) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS preferred_schedule_slots JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS student_note TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS note_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS schedule_pref_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS trial_owner_monitor_id VARCHAR(12) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS trial_contact VARCHAR(64) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reactivated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reactivate_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_trial_ts_settled_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_student_archive_reason_type') THEN
        ALTER TABLE dream.student_profiles
            ADD CONSTRAINT chk_student_archive_reason_type CHECK (
                (status <> 'ARCHIVED' AND archive_reason_type IS NULL)
                OR (status = 'ARCHIVED' AND archive_reason_type IN ('OFFICIAL_PAUSED', 'TRIAL_EXPIRED'))
            );
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_student_note_length') THEN
        ALTER TABLE dream.student_profiles
            ADD CONSTRAINT chk_student_note_length CHECK (char_length(student_note) <= 3000);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_student_profiles_trial_owner
ON dream.student_profiles (trial_owner_monitor_id, status)
WHERE deleted_at IS NULL AND trial_owner_monitor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_student_profiles_unbound_archive_scan
ON dream.student_profiles (status, created_at, reactivated_at, last_trial_ts_settled_at)
WHERE status = 'UNBOUND' AND deleted_at IS NULL;

-- 2. 学员档案生命周期状态流转时间轴表（Append-Only，家长与老师端不可见）
CREATE TABLE IF NOT EXISTS dream.student_profile_status_logs (
    id VARCHAR(12) PRIMARY KEY,
    student_profile_id VARCHAR(12) NOT NULL REFERENCES dream.student_profiles(id),
    from_status VARCHAR(16) DEFAULT NULL,
    to_status VARCHAR(16) NOT NULL,
    archive_reason_type VARCHAR(24) DEFAULT NULL,
    trigger_source VARCHAR(32) NOT NULL,
    actor_account_id VARCHAR(12) DEFAULT NULL,
    reason VARCHAR(200) DEFAULT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    trace_id VARCHAR(64) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_student_status_logs_profile_created
ON dream.student_profile_status_logs (student_profile_id, created_at DESC, id DESC);

-- 3. 家长自助认领防暴力枚举计数与冷却锁表（Serverless 多实例共享持久化）
CREATE TABLE IF NOT EXISTS dream.student_claim_guards (
    account_id VARCHAR(12) PRIMARY KEY,
    fail_count INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
