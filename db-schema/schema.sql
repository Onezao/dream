-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Database Schema for Dream System (PostgreSQL Single Schema: dream)
-- Phase 0: Base Schema Initialization
-- Note: Specific business tables will be individually designed and migrated module by module.

CREATE SCHEMA IF NOT EXISTS dream;

-- -----------------------------------------------------------------------------
-- Module 0A: Admin Accounts, User Preferences & Silent Audit Logs
-- (平台管理员白名单、用户偏好与后台静默合规操作留痕)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dream.admin_accounts (
    id VARCHAR(12) PRIMARY KEY,
    account_id VARCHAR(12) NOT NULL,
    display_name VARCHAR(50) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    is_permanent_primary BOOLEAN NOT NULL DEFAULT FALSE,
    note VARCHAR(128) DEFAULT NULL,
    granted_by VARCHAR(12) DEFAULT NULL,
    granted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    revoked_by VARCHAR(12) DEFAULT NULL,
    revoked_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_admin_account_status CHECK (status IN ('ACTIVE', 'REVOKED')),
    CONSTRAINT chk_permanent_primary_active CHECK (NOT is_permanent_primary OR (status = 'ACTIVE' AND deleted_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_accounts_account
ON dream.admin_accounts (account_id)
WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_accounts_permanent_primary
ON dream.admin_accounts (is_permanent_primary)
WHERE is_permanent_primary = TRUE AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS dream.user_preferences (
    id VARCHAR(12) PRIMARY KEY,
    account_id VARCHAR(12) NOT NULL,
    locale VARCHAR(16) NOT NULL DEFAULT 'zh-CN',
    timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Shanghai',
    parent_browse_unlocked_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT chk_user_pref_locale CHECK (locale IN ('zh-CN', 'en-US'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_preferences_account
ON dream.user_preferences (account_id);

-- -----------------------------------------------------------------------------
-- Module 1A: Student Profiles (学员与多孩档案)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dream.student_profiles (
    id VARCHAR(12) PRIMARY KEY,
    account_id VARCHAR(12) DEFAULT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    real_name VARCHAR(32) NOT NULL,
    english_name VARCHAR(24) NOT NULL,
    surname_initial CHAR(1) NOT NULL,
    age SMALLINT NOT NULL DEFAULT 0,
    nickname VARCHAR(30) NOT NULL,
    nickname_suffix VARCHAR(2) NOT NULL DEFAULT '',
    gender VARCHAR(12) NOT NULL DEFAULT 'undisclosed',
    birth_date DATE DEFAULT NULL,
    avatar_key VARCHAR(255) DEFAULT NULL,
    preferred_course_type_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    archive_reason_type VARCHAR(24) DEFAULT NULL,
    preferred_schedule_slots JSONB NOT NULL DEFAULT '[]'::jsonb,
    student_note TEXT NOT NULL DEFAULT '',
    note_version INTEGER NOT NULL DEFAULT 1,
    schedule_pref_version INTEGER NOT NULL DEFAULT 1,
    trial_owner_monitor_id VARCHAR(12) DEFAULT NULL,
    trial_contact VARCHAR(64) DEFAULT NULL,
    contact_info VARCHAR(64) NOT NULL DEFAULT '',
    classin_qr_key VARCHAR(255) DEFAULT NULL,
    claimed_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    archived_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    reactivated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    reactivate_count INTEGER NOT NULL DEFAULT 0,
    last_trial_ts_settled_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_student_status CHECK (status IN ('ACTIVE', 'UNBOUND', 'ARCHIVED')),
    CONSTRAINT chk_student_gender CHECK (gender IN ('male', 'female', 'undisclosed')),
    CONSTRAINT chk_student_age CHECK (age >= 0 AND age <= 99),
    CONSTRAINT chk_student_archive_reason_type CHECK (
        (status <> 'ARCHIVED' AND archive_reason_type IS NULL)
        OR (status = 'ARCHIVED' AND archive_reason_type IN ('OFFICIAL_PAUSED', 'TRIAL_EXPIRED'))
    ),
    CONSTRAINT chk_student_note_length CHECK (char_length(student_note) <= 3000)
);

CREATE INDEX IF NOT EXISTS idx_student_profiles_account 
ON dream.student_profiles (account_id) 
WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_student_profiles_nickname_lower 
ON dream.student_profiles (LOWER(nickname));

CREATE INDEX IF NOT EXISTS idx_student_profiles_trial_owner
ON dream.student_profiles (trial_owner_monitor_id, status)
WHERE deleted_at IS NULL AND trial_owner_monitor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_student_profiles_unbound_archive_scan
ON dream.student_profiles (status, created_at, reactivated_at, last_trial_ts_settled_at)
WHERE status = 'UNBOUND' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_student_profiles_nickname_prefix
ON dream.student_profiles (LOWER(nickname) text_pattern_ops)
WHERE deleted_at IS NULL AND status IN ('ACTIVE', 'UNBOUND');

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

CREATE TABLE IF NOT EXISTS dream.student_claim_guards (
    account_id VARCHAR(12) PRIMARY KEY,
    fail_count INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- Module 1B: Teacher Team, Monitor Profile, Price Tiers & Weekly Templates
-- -----------------------------------------------------------------------------

-- 1. 班长档案表 (教务经纪人)
CREATE TABLE IF NOT EXISTS dream.monitor_profiles (
    id VARCHAR(12) PRIMARY KEY,
    account_id VARCHAR(12) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    display_name VARCHAR(64) NOT NULL,
    phone VARCHAR(32) DEFAULT NULL,
    wechat_qr_key VARCHAR(255) DEFAULT NULL,
    appointed_by VARCHAR(12) DEFAULT NULL,
    appointed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    handover_frozen_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    handover_expires_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    resigned_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    resigned_by VARCHAR(12) DEFAULT NULL,
    is_platform_direct BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_monitor_status CHECK (status IN ('ACTIVE', 'HANDOVER_FROZEN', 'RESIGNED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_monitor_profiles_account 
ON dream.monitor_profiles (account_id) 
WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_monitor_profiles_platform_direct
ON dream.monitor_profiles (is_platform_direct)
WHERE is_platform_direct = TRUE AND deleted_at IS NULL;

-- 2. 全局老师价位字典表 (points 创建后不可改，未用可软删，已用仅停用/启用)
CREATE TABLE IF NOT EXISTS dream.price_tiers (
    id VARCHAR(12) PRIMARY KEY,
    points INTEGER NOT NULL CHECK (points >= 1 AND points <= 200),
    icon VARCHAR(16) NOT NULL,
    label_zh VARCHAR(32) NOT NULL,
    label_en VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_price_tier_status CHECK (status IN ('ACTIVE', 'DISABLED')),
    CONSTRAINT chk_price_tier_icon_nonempty CHECK (btrim(icon) <> '')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_price_tiers_points_active
ON dream.price_tiers (points)
WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_price_tiers_icon_active
ON dream.price_tiers (icon)
WHERE deleted_at IS NULL;

-- 3. 教师档案表 (Scheme B: 归属班长或平台直管班长档案，NOT NULL)
CREATE TABLE IF NOT EXISTS dream.teacher_profiles (
    id VARCHAR(12) PRIMARY KEY,
    account_id VARCHAR(12) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    display_name VARCHAR(64) NOT NULL,
    monitor_profile_id VARCHAR(12) NOT NULL REFERENCES dream.monitor_profiles(id),
    nationality_timezone VARCHAR(64) NOT NULL DEFAULT '',
    current_price_tier_id VARCHAR(12) DEFAULT NULL REFERENCES dream.price_tiers(id),
    intro_zh TEXT NOT NULL,
    intro_en TEXT NOT NULL,
    photo_key VARCHAR(255) DEFAULT NULL,
    avatar_crop_key VARCHAR(255) DEFAULT NULL,
    avatar_crop_source_key VARCHAR(255) DEFAULT NULL,
    gallery_photos JSONB NOT NULL DEFAULT '[]'::jsonb,
    video_key VARCHAR(255) DEFAULT NULL,
    classin_qr_key VARCHAR(255) DEFAULT NULL,
    resignation_date DATE DEFAULT NULL,
    resignation_set_by VARCHAR(12) DEFAULT NULL,
    resignation_set_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    resigned_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    reactivated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    reactivate_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_teacher_status CHECK (status IN ('INACTIVE', 'ACTIVE', 'ON_LEAVE', 'RESIGNING', 'RESIGNED'))
);

CREATE INDEX IF NOT EXISTS idx_teacher_profiles_monitor 
ON dream.teacher_profiles (monitor_profile_id) 
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_teacher_profiles_account 
ON dream.teacher_profiles (account_id) 
WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_profiles_account_unique
ON dream.teacher_profiles (account_id)
WHERE deleted_at IS NULL;

-- 3b. 专属邀请注册链接表 (一次性链接 + 30s 原子租约)
CREATE TABLE IF NOT EXISTS dream.registration_invite_links (
    id VARCHAR(12) PRIMARY KEY,
    invite_token VARCHAR(48) NOT NULL,
    target_role_hint VARCHAR(16) NOT NULL,
    internal_note VARCHAR(50) NOT NULL,
    created_by_account_id VARCHAR(12) NOT NULL,
    created_by_monitor_id VARCHAR(12) DEFAULT NULL REFERENCES dream.monitor_profiles(id),
    status VARCHAR(16) NOT NULL DEFAULT 'UNUSED',
    claiming_token VARCHAR(32) DEFAULT NULL,
    claiming_expires_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    registered_account_id VARCHAR(12) DEFAULT NULL,
    registered_email VARCHAR(255) DEFAULT NULL,
    registered_nickname VARCHAR(64) DEFAULT NULL,
    teacher_profile_id VARCHAR(12) DEFAULT NULL REFERENCES dream.teacher_profiles(id),
    used_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    revoked_by_account_id VARCHAR(12) DEFAULT NULL,
    revoked_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_invite_target_role_hint CHECK (target_role_hint IN ('parent', 'teacher')),
    CONSTRAINT chk_invite_status CHECK (status IN ('UNUSED', 'USED', 'REVOKED')),
    CONSTRAINT chk_invite_internal_note_nonempty CHECK (btrim(internal_note) <> '')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_registration_invite_links_token
ON dream.registration_invite_links (invite_token);

CREATE INDEX IF NOT EXISTS idx_registration_invite_links_status_created
ON dream.registration_invite_links (status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_registration_invite_links_creator_status
ON dream.registration_invite_links (created_by_account_id, status, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_teacher_profiles_price_tier
ON dream.teacher_profiles (current_price_tier_id)
WHERE deleted_at IS NULL AND current_price_tier_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_teacher_profiles_resignation_scan
ON dream.teacher_profiles (status, resignation_date)
WHERE status = 'RESIGNING' AND deleted_at IS NULL;

-- 4. 单师预约定时调价计划表 (最多 1 条 PENDING)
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

-- 5. 2色常规可约时段模板表 (UTC+8 单师单行 + 乐观锁)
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

-- 6. 老师/班长状态流转时间轴表 (Append-Only)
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

-- -----------------------------------------------------------------------------
-- Module 0A Silent Compliance Audit Logs (后台静默合规留痕表，Append-Only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dream.audit_logs (
    id VARCHAR(12) PRIMARY KEY,
    actor_account_id VARCHAR(12) NOT NULL,
    module VARCHAR(32) NOT NULL,
    action VARCHAR(64) NOT NULL,
    target_type VARCHAR(32) NOT NULL,
    target_id VARCHAR(12) NOT NULL,
    before_state JSONB DEFAULT NULL,
    after_state JSONB DEFAULT NULL,
    trace_id VARCHAR(64) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_module_created
ON dream.audit_logs (module, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_target
ON dream.audit_logs (target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_keyset_asc
ON dream.audit_logs (created_at ASC, id ASC);

-- -----------------------------------------------------------------------------
-- Shared Foundations: System Configs (动态运营参数与不可变基准锚点表)
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- Module 1C & Module 1E: Group Classes, Class Students, Courseware Catalog & Learning Progress
-- -----------------------------------------------------------------------------

-- 1. 1vN Group Classes (strictly 1vN, zero 1v1 virtual classes)
CREATE TABLE IF NOT EXISTS dream.classes (
    id VARCHAR(12) PRIMARY KEY,
    name VARCHAR(64) NOT NULL,
    short_name VARCHAR(12) NOT NULL,
    monitor_profile_id VARCHAR(12) NOT NULL REFERENCES dream.monitor_profiles(id),
    teacher_profile_id VARCHAR(12) DEFAULT NULL REFERENCES dream.teacher_profiles(id),
    max_students SMALLINT NOT NULL DEFAULT 3 CHECK (max_students >= 2 AND max_students <= 20),
    fee_points_per_lesson INTEGER NOT NULL CHECK (fee_points_per_lesson > 0),
    status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
    has_ever_ordered BOOLEAN NOT NULL DEFAULT FALSE,
    first_scheduled_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    auto_renewal_paused BOOLEAN NOT NULL DEFAULT FALSE,
    dissolve_reason VARCHAR(40) DEFAULT NULL,
    dissolve_disposition VARCHAR(32) DEFAULT NULL,
    dissolve_remark VARCHAR(200) DEFAULT NULL,
    dissolved_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    archived_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by VARCHAR(12) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_classes_status CHECK (status IN ('ACTIVE', 'ARCHIVED', 'DISSOLVED_EARLY')),
    CONSTRAINT chk_classes_dissolve_fields CHECK (
        status <> 'DISSOLVED_EARLY'
        OR (dissolve_reason IS NOT NULL AND dissolve_disposition IS NOT NULL AND dissolve_remark IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_classes_short_name_lower
ON dream.classes (LOWER(short_name))
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_classes_monitor_status
ON dream.classes (monitor_profile_id, status)
WHERE deleted_at IS NULL;

-- 2. Group Class Student Memberships (preserves historical REMOVED and CLASS_ARCHIVED_READONLY rows)
CREATE TABLE IF NOT EXISTS dream.class_students (
    id VARCHAR(12) PRIMARY KEY,
    class_id VARCHAR(12) NOT NULL REFERENCES dream.classes(id),
    student_profile_id VARCHAR(12) NOT NULL REFERENCES dream.student_profiles(id),
    status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
    bound_by VARCHAR(12) NOT NULL,
    bound_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    unbound_by VARCHAR(12) DEFAULT NULL,
    unbound_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_class_student_status CHECK (status IN ('ACTIVE', 'REMOVED', 'CLASS_ARCHIVED_READONLY'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_class_students_active_member
ON dream.class_students (class_id, student_profile_id)
WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_class_students_student
ON dream.class_students (student_profile_id, status, class_id);

-- 3. Platform Courseware Catalog (new records default to DISABLED)
CREATE TABLE IF NOT EXISTS dream.coursewares (
    id VARCHAR(12) PRIMARY KEY,
    name_zh VARCHAR(64) NOT NULL,
    name_en VARCHAR(64) NOT NULL,
    intro_zh TEXT NOT NULL DEFAULT '',
    intro_en TEXT NOT NULL DEFAULT '',
    cover_key VARCHAR(255) DEFAULT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'DISABLED',
    created_by VARCHAR(12) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_courseware_status CHECK (status IN ('DISABLED', 'ACTIVE'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_coursewares_name_zh_lower
ON dream.coursewares (LOWER(BTRIM(name_zh)))
WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_coursewares_name_en_lower
ON dream.coursewares (LOWER(BTRIM(name_en)))
WHERE deleted_at IS NULL;

-- 4. Courseware Levels (0..30 ordered levels with 0..9 sample image keys)
CREATE TABLE IF NOT EXISTS dream.courseware_levels (
    id VARCHAR(12) PRIMARY KEY,
    courseware_id VARCHAR(12) NOT NULL REFERENCES dream.coursewares(id),
    name_en VARCHAR(32) NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    sample_image_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_courseware_level_status CHECK (status IN ('ACTIVE', 'DISABLED')),
    CONSTRAINT uq_courseware_levels_id_cw UNIQUE (id, courseware_id)
);

CREATE INDEX IF NOT EXISTS idx_courseware_levels_cw_sort
ON dream.courseware_levels (courseware_id, sort_order ASC, id ASC)
WHERE deleted_at IS NULL;

-- 5. Unified Learning Progress (shared by 1v1 STUDENT and 1vN CLASS)
CREATE TABLE IF NOT EXISTS dream.learning_progress (
    id VARCHAR(12) PRIMARY KEY,
    target_type VARCHAR(16) NOT NULL,
    target_id VARCHAR(12) NOT NULL,
    courseware_id VARCHAR(12) NOT NULL REFERENCES dream.coursewares(id),
    current_level_id VARCHAR(12) DEFAULT NULL,
    process_note TEXT NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    last_updated_by_account_id VARCHAR(12) DEFAULT NULL,
    last_updated_by_role VARCHAR(16) DEFAULT NULL,
    last_updated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    last_teacher_updated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    primary_teacher_profile_id VARCHAR(12) DEFAULT NULL,
    teacher_update_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
    bound_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    removed_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_lp_target_type CHECK (target_type IN ('STUDENT', 'CLASS')),
    CONSTRAINT chk_lp_status CHECK (status IN ('ACTIVE', 'REMOVED')),
    CONSTRAINT chk_lp_note_length CHECK (char_length(process_note) <= 3000),
    CONSTRAINT fk_lp_level_same_courseware FOREIGN KEY (current_level_id, courseware_id)
        REFERENCES dream.courseware_levels(id, courseware_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_learning_progress_active_binding
ON dream.learning_progress (target_type, target_id, courseware_id)
WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_learning_progress_target
ON dream.learning_progress (target_type, target_id, status, sort_order ASC);

-- Synced from migration_v017_m2a_student_search_verification.sql (course_orders created in migration_v010)
DO $$
BEGIN
    IF to_regclass('dream.course_orders') IS NOT NULL THEN
        CREATE INDEX IF NOT EXISTS idx_course_orders_student_paid_latest
        ON dream.course_orders (student_profile_id, updated_at DESC, id DESC)
        WHERE order_kind = 'ONE_ON_ONE' AND status = 'PAID';
    END IF;
END $$;

-- Synced from migration_v021_m2a_m3d_pre_schedule_hold.sql
DO $$
BEGIN
    IF to_regclass('dream.course_orders') IS NOT NULL THEN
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
    END IF;

    IF to_regclass('dream.teacher_slot_occupancies') IS NOT NULL THEN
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

        DROP INDEX IF EXISTS dream.idx_occupancies_renewal_order;
        CREATE INDEX idx_occupancies_renewal_order
            ON dream.teacher_slot_occupancies (renewal_order_id)
            WHERE occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD');

        DROP INDEX IF EXISTS dream.idx_occupancies_hold_student;
        CREATE INDEX idx_occupancies_hold_student
            ON dream.teacher_slot_occupancies (hold_student_profile_id, lesson_date)
            WHERE occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD');
    END IF;

    IF to_regclass('dream.schedule_batch_tasks') IS NOT NULL THEN
        ALTER TABLE dream.schedule_batch_tasks
            ADD COLUMN IF NOT EXISTS pre_scheduled_order_id VARCHAR(12) NULL REFERENCES dream.course_orders(id);

        CREATE INDEX IF NOT EXISTS idx_schedule_batch_pre_order
            ON dream.schedule_batch_tasks (pre_scheduled_order_id)
            WHERE pre_scheduled_order_id IS NOT NULL;
    END IF;
END $$;
