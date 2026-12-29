-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v022: Module 0B - Trial Order Max Lessons Config Seed
-- Scope: Seed the editable `trial_order_max_lessons` system config (default 50, range 1-100).
--        No new tables or CHECK constraints; the read layer validates 1-100 and falls back to 50.

BEGIN;

INSERT INTO dream.system_configs (id, config_key, value_json, description, is_editable, is_locked_immutable)
SELECT 'cfg_tril_001', 'trial_order_max_lessons', '50'::jsonb,
       'Max lessons per single 1v1 order/pre-schedule for UNBOUND trial student (1-100)', TRUE, FALSE
WHERE NOT EXISTS (
  SELECT 1 FROM dream.system_configs WHERE config_key='trial_order_max_lessons' AND deleted_at IS NULL
);

COMMIT;
