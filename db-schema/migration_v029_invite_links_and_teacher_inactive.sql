/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */
-- Migration v029: Registration Invite Links & Teacher INACTIVE Lifecycle
-- Scope:
--   1. Create dream.registration_invite_links with 30s atomic claim lease columns and indexes.
--   2. Fail-Closed validation for active unbound dream.teacher_profiles (account_id IS NULL),
--      backfill soft-deleted legacy archive rows, convert bound PENDING_BIND to INACTIVE,
--      tighten chk_teacher_status and account_id NOT NULL, and rebuild account indexes.

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Create dream.registration_invite_links
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 2. Fail-Closed Migration: dream.teacher_profiles PENDING_BIND -> INACTIVE & account_id NOT NULL
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_active_unbound_count INTEGER;
BEGIN
    -- 1. Fail-Closed guard: abort if any active (non-deleted) unbound teacher draft exists
    SELECT COUNT(*) INTO v_active_unbound_count
    FROM dream.teacher_profiles tp
    WHERE tp.deleted_at IS NULL
      AND tp.account_id IS NULL;

    IF v_active_unbound_count > 0 THEN
        RAISE EXCEPTION 'Migration v029 aborted: % active unbound teacher_profiles (account_id IS NULL) must be bound or manually soft-deleted first', v_active_unbound_count;
    END IF;

    -- 2. Backfill non-colliding placeholder for soft-deleted historical archive rows with NULL account_id
    UPDATE dream.teacher_profiles
    SET account_id = 'DEL_' || left(id, 8), updated_at = NOW()
    WHERE deleted_at IS NOT NULL AND account_id IS NULL;

    -- 3. Temporarily drop chk_teacher_status and convert bound PENDING_BIND rows to INACTIVE
    ALTER TABLE dream.teacher_profiles DROP CONSTRAINT IF EXISTS chk_teacher_status;

    UPDATE dream.teacher_profiles
    SET status = 'INACTIVE', updated_at = NOW()
    WHERE account_id IS NOT NULL AND status = 'PENDING_BIND';
END $$;

-- 4. Rebuild chk_teacher_status, enforce account_id NOT NULL, and update account indexes
ALTER TABLE dream.teacher_profiles
    ADD CONSTRAINT chk_teacher_status
    CHECK (status IN ('INACTIVE', 'ACTIVE', 'ON_LEAVE', 'RESIGNING', 'RESIGNED'));

ALTER TABLE dream.teacher_profiles
    ALTER COLUMN account_id SET NOT NULL;

DROP INDEX IF EXISTS dream.idx_teacher_profiles_account;
CREATE INDEX IF NOT EXISTS idx_teacher_profiles_account
ON dream.teacher_profiles (account_id)
WHERE deleted_at IS NULL;

DROP INDEX IF EXISTS dream.uq_teacher_profiles_account_unique;
CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_profiles_account_unique
ON dream.teacher_profiles (account_id)
WHERE deleted_at IS NULL;

COMMIT;
