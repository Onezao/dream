-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v010: Module 2A & 2B - Course Orders, Timeslots (Financial Skeleton), Credit Deductions & Entity State Logs
-- Scope: Create dream.course_orders, dream.course_order_items, dream.course_order_proofs,
--        dream.course_order_reallocation_logs, dream.timeslots, dream.credit_deductions,
--        dream.credit_deduction_order_slices, dream.credit_deduction_proofs, and dream.entity_state_logs.

-- 1. Course orders master table
CREATE TABLE IF NOT EXISTS dream.course_orders (
    id VARCHAR(12) PRIMARY KEY,
    order_kind VARCHAR(16) NOT NULL,                       -- ONE_ON_ONE | GROUP
    source VARCHAR(16) NOT NULL DEFAULT 'MANUAL',          -- MANUAL | AUTO_RENEWAL | QUICK_BOOKING
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING_CONFIRM', -- PENDING_CONFIRM | PAID | CANCELLED
    student_profile_id VARCHAR(12) REFERENCES dream.student_profiles(id),   -- NULL for GROUP orders
    parent_account_id VARCHAR(12) DEFAULT NULL,            -- NULL before trial claim; backfilled upon claim
    class_id VARCHAR(12) REFERENCES dream.classes(id),     -- Only for GROUP orders
    holder_account_id VARCHAR(12) NOT NULL,                -- Permanently locked funds holder (monitor/platform)
    intended_teacher_profile_id VARCHAR(12) REFERENCES dream.teacher_profiles(id),
    has_extra_prep_fee BOOLEAN NOT NULL DEFAULT FALSE,
    total_lessons INTEGER NOT NULL CHECK (total_lessons >= 1),
    expected_points INTEGER DEFAULT NULL,                  -- NULL for GROUP orders
    received_points INTEGER NOT NULL CHECK (received_points > 0),
    force_submit_reason VARCHAR(200) DEFAULT NULL,
    cancel_reason VARCHAR(200) DEFAULT NULL,
    negotiation_status VARCHAR(16) DEFAULT NULL,           -- PENDING_MONITOR | HANDLED
    negotiation_tags JSONB DEFAULT NULL,
    negotiation_note VARCHAR(200) DEFAULT NULL,
    has_proof BOOLEAN NOT NULL DEFAULT FALSE,
    renewal_cycle_start DATE DEFAULT NULL,
    renewal_target_key VARCHAR(32) DEFAULT NULL,           -- 1v1:${studentId}:${teacherId} (29) / grp:${classId} (16)
    overdue_cancel_at TIMESTAMPTZ DEFAULT NULL,
    hold_skip_reason VARCHAR(64) DEFAULT NULL,             -- HOLD_PORT_NOT_READY | ZERO_FREE_WEEKS
    linked_dissolved_class_id VARCHAR(12) DEFAULT NULL REFERENCES dream.classes(id),
    business_remark VARCHAR(200) DEFAULT NULL,
    edit_version INTEGER NOT NULL DEFAULT 0,
    created_by VARCHAR(12) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_course_orders_kind CHECK (order_kind IN ('ONE_ON_ONE','GROUP')),
    CONSTRAINT chk_course_orders_source CHECK (source IN ('MANUAL','AUTO_RENEWAL','QUICK_BOOKING')),
    CONSTRAINT chk_course_orders_status CHECK (status IN ('PENDING_CONFIRM','PAID','CANCELLED')),
    CONSTRAINT chk_auto_renewal_overdue CHECK (source <> 'AUTO_RENEWAL' OR overdue_cancel_at IS NOT NULL),
    CONSTRAINT chk_course_orders_target CHECK (
      (order_kind = 'GROUP' AND class_id IS NOT NULL AND student_profile_id IS NULL)
      OR (order_kind = 'ONE_ON_ONE' AND student_profile_id IS NOT NULL AND class_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_course_orders_list ON dream.course_orders (status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_course_orders_holder ON dream.course_orders (holder_account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_course_orders_student ON dream.course_orders (student_profile_id, status);
CREATE INDEX IF NOT EXISTS idx_course_orders_parent ON dream.course_orders (parent_account_id, status, created_at DESC) WHERE parent_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_course_orders_pending ON dream.course_orders (source, overdue_cancel_at) WHERE status = 'PENDING_CONFIRM';
CREATE UNIQUE INDEX IF NOT EXISTS uq_course_orders_auto_renewal
ON dream.course_orders (renewal_target_key, renewal_cycle_start)
WHERE source = 'AUTO_RENEWAL' AND status <> 'CANCELLED';

-- 2. 1v1 price tier line items
CREATE TABLE IF NOT EXISTS dream.course_order_items (
    id VARCHAR(12) PRIMARY KEY,
    order_id VARCHAR(12) NOT NULL REFERENCES dream.course_orders(id),
    line_no SMALLINT NOT NULL,
    price_tier_id VARCHAR(12) NOT NULL REFERENCES dream.price_tiers(id),
    price_tier_points INTEGER NOT NULL CHECK (price_tier_points > 0),
    lesson_count INTEGER NOT NULL CHECK (lesson_count >= 1),
    allocated_points INTEGER NOT NULL CHECK (allocated_points > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (order_id, line_no)
);

-- 3. Order payment proofs (private S3 keys only)
CREATE TABLE IF NOT EXISTS dream.course_order_proofs (
    id VARCHAR(12) PRIMARY KEY,
    order_id VARCHAR(12) NOT NULL REFERENCES dream.course_orders(id),
    object_key VARCHAR(512) NOT NULL CHECK (object_key LIKE 'private/dream/orders/proofs/%'),
    uploaded_by VARCHAR(12) NOT NULL,
    uploader_role VARCHAR(16) NOT NULL CHECK (uploader_role IN ('MONITOR','ADMIN','PARENT')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_course_order_proofs_key UNIQUE (order_id, object_key)
);
CREATE INDEX IF NOT EXISTS idx_course_order_proofs_order ON dream.course_order_proofs (order_id);

-- 4. Same-family credit reallocation logs
CREATE TABLE IF NOT EXISTS dream.course_order_reallocation_logs (
    id VARCHAR(12) PRIMARY KEY,
    from_student_profile_id VARCHAR(12) NOT NULL REFERENCES dream.student_profiles(id),
    to_student_profile_id VARCHAR(12) NOT NULL REFERENCES dream.student_profiles(id),
    primary_holder_account_id VARCHAR(12) DEFAULT NULL,
    total_lessons INTEGER NOT NULL CHECK (total_lessons >= 1),
    detail_json JSONB NOT NULL,
    remark VARCHAR(200) NOT NULL,
    created_by VARCHAR(12) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_realloc_distinct CHECK (from_student_profile_id <> to_student_profile_id)
);

-- 5. Timeslots (minimal asset & financial snapshot skeleton; M3 extends scheduling columns)
CREATE TABLE IF NOT EXISTS dream.timeslots (
    id VARCHAR(12) PRIMARY KEY,
    slot_kind VARCHAR(12) NOT NULL,                        -- ONE_ON_ONE | GROUP
    status VARCHAR(16) NOT NULL DEFAULT 'UNSCHEDULED',     -- UNSCHEDULED | SCHEDULED | COMPLETED | CANCELLED
    order_id VARCHAR(12) NOT NULL REFERENCES dream.course_orders(id),
    student_profile_id VARCHAR(12) REFERENCES dream.student_profiles(id),
    class_id VARCHAR(12) REFERENCES dream.classes(id),
    holder_account_id VARCHAR(12) NOT NULL,                -- Permanently locked
    price_tier_points INTEGER DEFAULT NULL,                -- Immutable 1v1 tier points
    extra_prep_fee_points INTEGER NOT NULL DEFAULT 0,      -- 0 | 10 (immutable)
    total_points INTEGER NOT NULL CHECK (total_points > 0),-- Immutable per-lesson snapshot points
    schedule_kind VARCHAR(8) DEFAULT NULL,                 -- FIXED | TEMP | NULL
    cancelled_reason VARCHAR(32) DEFAULT NULL,             -- DEDUCTION | CLASS_DISSOLVE | ABNORMAL_ROLLBACK
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_timeslots_kind CHECK (slot_kind IN ('ONE_ON_ONE','GROUP')),
    CONSTRAINT chk_timeslots_status CHECK (status IN ('UNSCHEDULED','SCHEDULED','COMPLETED','CANCELLED')),
    CONSTRAINT chk_timeslots_prep CHECK (extra_prep_fee_points IN (0,10)),
    CONSTRAINT chk_timeslots_target CHECK (
      (slot_kind = 'GROUP' AND class_id IS NOT NULL AND student_profile_id IS NULL)
      OR (slot_kind = 'ONE_ON_ONE' AND student_profile_id IS NOT NULL AND class_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_timeslots_fifo
ON dream.timeslots (student_profile_id, price_tier_points, extra_prep_fee_points, holder_account_id, created_at ASC, id ASC)
WHERE status = 'UNSCHEDULED' AND slot_kind = 'ONE_ON_ONE';
CREATE INDEX IF NOT EXISTS idx_timeslots_order ON dream.timeslots (order_id, status);
CREATE INDEX IF NOT EXISTS idx_timeslots_class ON dream.timeslots (class_id, status) WHERE class_id IS NOT NULL;

-- 6. Credit deductions ledger (immutable financial records)
CREATE TABLE IF NOT EXISTS dream.credit_deductions (
    id VARCHAR(12) PRIMARY KEY,
    deduction_kind VARCHAR(24) NOT NULL,                   -- ONE_ON_ONE_MANUAL | GROUP_CLASS_DISSOLVE
    student_profile_id VARCHAR(12) REFERENCES dream.student_profiles(id),
    class_id VARCHAR(12) REFERENCES dream.classes(id),
    source_tag VARCHAR(32) DEFAULT NULL,                   -- DISSOLVE_REFUND | DISSOLVE_CARRYOVER
    total_lessons INTEGER NOT NULL CHECK (total_lessons >= 1),
    total_points INTEGER NOT NULL CHECK (total_points >= 0),
    finance_remark VARCHAR(200) NOT NULL,
    detail_json JSONB NOT NULL,
    operator_account_id VARCHAR(12) NOT NULL,
    is_admin_fallback BOOLEAN NOT NULL DEFAULT FALSE,
    dispute_status VARCHAR(24) NOT NULL DEFAULT 'NONE',    -- NONE | PENDING_MASTER_REVIEW | RESOLVED
    dispute_note VARCHAR(200) DEFAULT NULL,
    dispute_raised_at TIMESTAMPTZ DEFAULT NULL,
    dispute_resolved_by VARCHAR(12) DEFAULT NULL,
    dispute_resolved_at TIMESTAMPTZ DEFAULT NULL,
    dispute_deadline_at TIMESTAMPTZ DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_deduction_kind CHECK (deduction_kind IN ('ONE_ON_ONE_MANUAL','GROUP_CLASS_DISSOLVE')),
    CONSTRAINT chk_deduction_dispute CHECK (dispute_status IN ('NONE','PENDING_MASTER_REVIEW','RESOLVED'))
);
CREATE INDEX IF NOT EXISTS idx_credit_deductions_keyset ON dream.credit_deductions (created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_credit_deductions_student ON dream.credit_deductions (student_profile_id, created_at ASC, id ASC);

-- 7. Credit deduction order slices (1 deduction <-> 1..N original orders)
CREATE TABLE IF NOT EXISTS dream.credit_deduction_order_slices (
    id VARCHAR(12) PRIMARY KEY,
    deduction_id VARCHAR(12) NOT NULL REFERENCES dream.credit_deductions(id),
    order_id VARCHAR(12) NOT NULL REFERENCES dream.course_orders(id),
    holder_account_id VARCHAR(12) NOT NULL,
    lesson_count INTEGER NOT NULL CHECK (lesson_count >= 1),
    points INTEGER NOT NULL CHECK (points >= 0),
    UNIQUE (deduction_id, order_id, holder_account_id)
);
CREATE INDEX IF NOT EXISTS idx_deduction_slices_order ON dream.credit_deduction_order_slices (order_id);

-- 8. Credit deduction proofs (admin fallback)
CREATE TABLE IF NOT EXISTS dream.credit_deduction_proofs (
    id VARCHAR(12) PRIMARY KEY,
    deduction_id VARCHAR(12) NOT NULL REFERENCES dream.credit_deductions(id),
    object_key VARCHAR(512) NOT NULL CHECK (object_key LIKE 'private/dream/refunds/proofs/%'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_credit_deduction_proofs_key UNIQUE (deduction_id, object_key)
);

-- 9. Entity state transition logs (shared read-only timeline)
CREATE TABLE IF NOT EXISTS dream.entity_state_logs (
    id VARCHAR(12) PRIMARY KEY,
    entity_type VARCHAR(24) NOT NULL,
    entity_id VARCHAR(12) NOT NULL,
    from_status VARCHAR(24) DEFAULT NULL,
    to_status VARCHAR(24) NOT NULL,
    actor_account_id VARCHAR(12) DEFAULT NULL,             -- NULL for system / cron
    reason VARCHAR(200) DEFAULT NULL,
    context_json JSONB DEFAULT NULL,
    trace_id VARCHAR(64) DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_entity_state_logs_entity ON dream.entity_state_logs (entity_type, entity_id, created_at ASC, id ASC);
