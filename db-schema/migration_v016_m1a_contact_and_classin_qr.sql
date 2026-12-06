-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v016: Module 1A - Student Profile Contact Info & ClassIn QR Code
-- Scope: Add contact_info and classin_qr_key to dream.student_profiles,
--        and backfill contact_info from trial_contact (non-unique; keep trial_contact for compatibility).

BEGIN;

ALTER TABLE dream.student_profiles
    ADD COLUMN IF NOT EXISTS contact_info VARCHAR(64) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS classin_qr_key VARCHAR(255) DEFAULT NULL;

UPDATE dream.student_profiles
   SET contact_info = trial_contact
 WHERE trial_contact IS NOT NULL
   AND contact_info = '';

COMMIT;
