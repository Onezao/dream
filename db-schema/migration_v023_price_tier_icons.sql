-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v023: Add icon column and constraints to dream.price_tiers, backfill 16/18/21, seed 1/26/31/39/45 (total 8 tiers).
-- Idempotent and safe for repeated execution.

-- 1. Add nullable icon column first for staged backfill
ALTER TABLE dream.price_tiers
    ADD COLUMN IF NOT EXISTS icon VARCHAR(16);

-- 2. Backfill existing standard 3 tiers (16 / 18 / 21)
UPDATE dream.price_tiers
SET icon = CASE points
    WHEN 16 THEN '🍬'
    WHEN 18 THEN '🍭'
    WHEN 21 THEN '🍫'
    ELSE icon
END,
updated_at = NOW()
WHERE deleted_at IS NULL
  AND points IN (16, 18, 21)
  AND (icon IS NULL OR btrim(icon) = '');

-- 3. Idempotent seed of 5 new tiers (total 8 standard tiers)
INSERT INTO dream.price_tiers (id, points, label_zh, label_en, icon, status, created_by)
VALUES
    ('prtDev000001', 1, '1积分', '1 Pts', '🥚', 'ACTIVE', NULL),
    ('prtDev000026', 26, '26积分', '26 Pts', '🍰', 'ACTIVE', NULL),
    ('prtDev000031', 31, '31积分', '31 Pts', '🍉', 'ACTIVE', NULL),
    ('prtDev000039', 39, '39积分', '39 Pts', '🍇', 'ACTIVE', NULL),
    ('prtDev000045', 45, '45积分', '45 Pts', '🍒', 'ACTIVE', NULL)
ON CONFLICT (points) WHERE deleted_at IS NULL
DO UPDATE SET
    icon = EXCLUDED.icon,
    updated_at = NOW()
WHERE dream.price_tiers.icon IS NULL
   OR btrim(dream.price_tiers.icon) = ''
   OR (dream.price_tiers.points = 31 AND dream.price_tiers.icon = '🧃')
   OR (dream.price_tiers.points = 39 AND dream.price_tiers.icon = '🍸')
   OR (dream.price_tiers.points = 45 AND dream.price_tiers.icon = '🍹');

-- 4. Backfill soft-deleted legacy rows with fallback icon (excluded from active unique index)
UPDATE dream.price_tiers
SET icon = '🏷️'
WHERE deleted_at IS NOT NULL
  AND (icon IS NULL OR btrim(icon) = '');

-- 5. Fail-fast guard: ensure no non-deleted non-standard tier lacks an explicit icon
DO $$
DECLARE
    missing_points TEXT;
BEGIN
    SELECT string_agg(points::text, ', ' ORDER BY points)
    INTO missing_points
    FROM dream.price_tiers
    WHERE deleted_at IS NULL
      AND (icon IS NULL OR btrim(icon) = '');

    IF missing_points IS NOT NULL THEN
        RAISE EXCEPTION 'Migration v023 aborted: active/disabled price_tiers rows missing icon for points [%]', missing_points;
    END IF;
END $$;

-- 6. Enforce NOT NULL, non-empty CHECK, and partial unique index on active/non-deleted rows
ALTER TABLE dream.price_tiers
    ALTER COLUMN icon SET NOT NULL;

ALTER TABLE dream.price_tiers
    DROP CONSTRAINT IF EXISTS chk_price_tier_icon_nonempty;

ALTER TABLE dream.price_tiers
    ADD CONSTRAINT chk_price_tier_icon_nonempty CHECK (btrim(icon) <> '');

CREATE UNIQUE INDEX IF NOT EXISTS uq_price_tiers_icon_active
ON dream.price_tiers (icon)
WHERE deleted_at IS NULL;
