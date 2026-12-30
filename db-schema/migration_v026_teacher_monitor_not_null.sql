-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v026: Scheme B - Protected "平台直管" monitor profile & teacher_profiles.monitor_profile_id NOT NULL
-- Scope: Add is_platform_direct marker + unique partial index on dream.monitor_profiles,
--        provision/activate platform-direct monitor profile for active permanent primary admin,
--        backfill NULL teacher_profiles.monitor_profile_id, and enforce NOT NULL.

BEGIN;

-- 1. Idempotently add is_platform_direct column and unique partial index on dream.monitor_profiles
ALTER TABLE dream.monitor_profiles
    ADD COLUMN IF NOT EXISTS is_platform_direct BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_monitor_profiles_platform_direct
ON dream.monitor_profiles (is_platform_direct)
WHERE is_platform_direct = TRUE AND deleted_at IS NULL;

-- 2. Provision/ensure active platform-direct monitor profile & backfill NULL teacher_profiles
DO $$
DECLARE
    v_primary_account_id VARCHAR(12);
    v_primary_display_name VARCHAR(64);
    v_monitor_id VARCHAR(12);
BEGIN
    SELECT account_id, display_name
      INTO v_primary_account_id, v_primary_display_name
      FROM dream.admin_accounts
     WHERE is_permanent_primary = TRUE
       AND status = 'ACTIVE'
       AND deleted_at IS NULL
     LIMIT 1;

    IF v_primary_account_id IS NULL THEN
        RAISE EXCEPTION 'Migration v026 aborted: active permanent primary admin not found in dream.admin_accounts';
    END IF;

    SELECT id
      INTO v_monitor_id
      FROM dream.monitor_profiles
     WHERE account_id = v_primary_account_id
       AND deleted_at IS NULL
     LIMIT 1;

    IF v_monitor_id IS NULL THEN
        v_monitor_id := 'mp_' || substr(md5(v_primary_account_id || '_platform_direct'), 1, 9);

        INSERT INTO dream.monitor_profiles (
            id,
            account_id,
            status,
            display_name,
            is_platform_direct,
            appointed_by,
            appointed_at
        )
        VALUES (
            v_monitor_id,
            v_primary_account_id,
            'ACTIVE',
            COALESCE(NULLIF(btrim(v_primary_display_name), ''), '平台直管'),
            TRUE,
            v_primary_account_id,
            NOW()
        );
    ELSE
        UPDATE dream.monitor_profiles
           SET status = 'ACTIVE',
               is_platform_direct = TRUE,
               handover_frozen_at = NULL,
               handover_expires_at = NULL,
               resigned_at = NULL,
               resigned_by = NULL,
               updated_at = NOW()
         WHERE id = v_monitor_id;
    END IF;

    UPDATE dream.teacher_profiles
       SET monitor_profile_id = v_monitor_id,
           updated_at = NOW()
     WHERE monitor_profile_id IS NULL;
END $$;

-- 3. Enforce NOT NULL on dream.teacher_profiles.monitor_profile_id
ALTER TABLE dream.teacher_profiles
    ALTER COLUMN monitor_profile_id SET NOT NULL;

COMMIT;
