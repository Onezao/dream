-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v018: Module 2A - Auto-Renewal Urgent Reminder Config Seed
-- Scope: Seed the editable `auto_renewal_urgent_remind_hours` system config (default 48, range 24-72).
--        No new tables or CHECK constraints; the read layer validates 24-72 and falls back to 48.

BEGIN;

INSERT INTO dream.system_configs (id, config_key, value_json, description, is_editable, is_locked_immutable)
SELECT 'cfg_rnwl_001', 'auto_renewal_urgent_remind_hours', '48'::jsonb,
       'Auto-renewal urgent reminder lead hours (24-72)', TRUE, FALSE
WHERE NOT EXISTS (
  SELECT 1 FROM dream.system_configs WHERE config_key='auto_renewal_urgent_remind_hours' AND deleted_at IS NULL
);

COMMIT;
