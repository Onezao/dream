-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v008: Module 1B - Teacher Team, Monitor Profile Lifecycle, Price Tiers & Weekly Templates
-- Scope: Upgrade dream.monitor_profiles and dream.teacher_profiles, create dream.price_tiers (with seed),
--        dream.teacher_price_schedules, dream.teacher_weekly_templates, and dream.staff_status_logs.

-- 1. Upgrade dream.monitor_profiles (wechat QR, appointment & handover freeze lifecycle)
ALTER TABLE dream.monitor_profiles
    ADD COLUMN IF NOT EXISTS wechat_qr_key VARCHAR(255) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS appointed_by VARCHAR(12) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS appointed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS handover_frozen_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS handover_expires_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS resigned_by VARCHAR(12) DEFAULT NULL;

ALTER TABLE dream.monitor_profiles DROP CONSTRAINT IF EXISTS chk_monitor_status;
ALTER TABLE dream.monitor_profiles ADD CONSTRAINT chk_monitor_status CHECK (status IN ('ACTIVE', 'HANDOVER_FROZEN', 'RESIGNED'));

-- 2. Create dream.price_tiers (global teacher price tier dictionary: points immutable after creation)
CREATE TABLE IF NOT EXISTS dream.price_tiers (
    id VARCHAR(12) PRIMARY KEY,
    points INTEGER NOT NULL CHECK (points >= 1 AND points <= 200),
    label_zh VARCHAR(32) NOT NULL,
    label_en VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_price_tier_status CHECK (status IN ('ACTIVE', 'DISABLED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_price_tiers_points_active
ON dream.price_tiers (points)
WHERE deleted_at IS NULL;

-- Idempotent seed data for default active price tiers (16, 18, 21 points)
INSERT INTO dream.price_tiers (id, points, label_zh, label_en, status, created_by)
VALUES
    ('prtDev000016', 16, '16积分', '16 Pts', 'ACTIVE', NULL),
    ('prtDev000018', 18, '18积分', '18 Pts', 'ACTIVE', NULL),
    ('prtDev000021', 21, '21积分', '21 Pts', 'ACTIVE', NULL)
ON CONFLICT (points) WHERE deleted_at IS NULL DO NOTHING;

-- 3. Upgrade dream.teacher_profiles (clean V0 columns, nullable monitor, timezone/price/media/resignation)
ALTER TABLE dream.teacher_profiles
    ALTER COLUMN monitor_profile_id DROP NOT NULL,
    DROP COLUMN IF EXISTS level_id,
    DROP COLUMN IF EXISTS skill_course_type_ids,
    ADD COLUMN IF NOT EXISTS nationality_timezone VARCHAR(64) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS current_price_tier_id VARCHAR(12) DEFAULT NULL REFERENCES dream.price_tiers(id),
    ADD COLUMN IF NOT EXISTS avatar_crop_key VARCHAR(255) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS avatar_crop_source_key VARCHAR(255) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS gallery_photos JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS resignation_date DATE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS resignation_set_by VARCHAR(12) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS resignation_set_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reactivated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reactivate_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE dream.teacher_profiles DROP CONSTRAINT IF EXISTS chk_teacher_status;
ALTER TABLE dream.teacher_profiles ADD CONSTRAINT chk_teacher_status CHECK (status IN ('PENDING_BIND', 'ACTIVE', 'ON_LEAVE', 'RESIGNING', 'RESIGNED'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_profiles_account_unique
ON dream.teacher_profiles (account_id)
WHERE account_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_teacher_profiles_price_tier
ON dream.teacher_profiles (current_price_tier_id)
WHERE deleted_at IS NULL AND current_price_tier_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_teacher_profiles_resignation_scan
ON dream.teacher_profiles (status, resignation_date)
WHERE status = 'RESIGNING' AND deleted_at IS NULL;

-- 4. Create dream.teacher_price_schedules (at most 1 PENDING scheduled price change per teacher)
CREATE TABLE IF NOT EXISTS dream.teacher_price_schedules (
    id VARCHAR(12) PRIMARY KEY,
    teacher_profile_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
    from_price_tier_id VARCHAR(12) NOT NULL REFERENCES dream.price_tiers(id),
    to_price_tier_id VARCHAR(12) NOT NULL REFERENCES dream.price_tiers(id),
    effective_date DATE NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    created_by VARCHAR(12) NOT NULL,
    applied_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    cancelled_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    cancelled_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_price_schedule_status CHECK (
        status IN ('PENDING', 'APPLIED', 'CANCELLED_MANUAL', 'CANCELLED_BY_IMMEDIATE', 'CANCELLED_BY_RESIGN')
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_pending_price_schedule
ON dream.teacher_price_schedules (teacher_profile_id)
WHERE status = 'PENDING' AND deleted_at IS NULL;

-- 5. Create dream.teacher_weekly_templates (2-color regular availability template in UTC+8)
CREATE TABLE IF NOT EXISTS dream.teacher_weekly_templates (
    id VARCHAR(12) PRIMARY KEY,
    teacher_profile_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
    slots_by_day JSONB NOT NULL DEFAULT '{"1":[],"2":[],"3":[],"4":[],"5":[],"6":[],"7":[]}'::jsonb,
    version INTEGER NOT NULL DEFAULT 1,
    updated_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_weekly_template_teacher
ON dream.teacher_weekly_templates (teacher_profile_id);

-- 6. Create dream.staff_status_logs (append-only lifecycle timeline for TEACHER & MONITOR)
CREATE TABLE IF NOT EXISTS dream.staff_status_logs (
    id VARCHAR(12) PRIMARY KEY,
    entity_type VARCHAR(16) NOT NULL,
    entity_id VARCHAR(12) NOT NULL,
    from_status VARCHAR(24) DEFAULT NULL,
    to_status VARCHAR(24) NOT NULL,
    trigger_source VARCHAR(40) NOT NULL,
    actor_account_id VARCHAR(12) DEFAULT NULL,
    reason VARCHAR(200) DEFAULT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    trace_id VARCHAR(64) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_staff_status_log_type CHECK (entity_type IN ('TEACHER', 'MONITOR'))
);

CREATE INDEX IF NOT EXISTS idx_staff_status_logs_entity
ON dream.staff_status_logs (entity_type, entity_id, created_at DESC, id DESC);
