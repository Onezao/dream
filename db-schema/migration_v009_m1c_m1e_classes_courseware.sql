-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v009: Module 1C & Module 1E - Group Classes, Class Students, Courseware Catalog & Learning Progress
-- Scope: Create dream.classes, dream.class_students, dream.coursewares, dream.courseware_levels, and dream.learning_progress.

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
