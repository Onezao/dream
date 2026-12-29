/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { usePriceTierStore } from '../stores/priceTier';

export const PRICE_TIER_FALLBACK_ICON = '🏷️';

function sanitizeNonNumericIcon(candidate?: string | null): string | null {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed || /\d/.test(trimmed)) return null;
  return trimmed;
}

function tryGetPriceTierStore() {
  try {
    return usePriceTierStore();
  } catch {
    return null;
  }
}

/**
 * L1 Icon-only formatter.
 * Resolves a non-numeric Emoji icon from directIcon or the Pinia price tier catalog cache.
 * Falls back to 🏷️ and NEVER returns digits.
 */
export function formatPriceTierIconOnly(
  pointsOrIdOrIcon?: number | string | null,
  directIcon?: string | null
): string {
  const explicit = sanitizeNonNumericIcon(directIcon);
  if (explicit) {
    return explicit;
  }

  const store = tryGetPriceTierStore();

  if (typeof pointsOrIdOrIcon === 'number' && Number.isFinite(pointsOrIdOrIcon)) {
    const matched = sanitizeNonNumericIcon(store?.byPoints.get(pointsOrIdOrIcon)?.icon);
    return matched ?? PRICE_TIER_FALLBACK_ICON;
  }

  if (typeof pointsOrIdOrIcon === 'string') {
    const trimmed = pointsOrIdOrIcon.trim();
    if (!trimmed) {
      return PRICE_TIER_FALLBACK_ICON;
    }

    const byIdMatch = sanitizeNonNumericIcon(store?.byId.get(trimmed)?.icon);
    if (byIdMatch) {
      return byIdMatch;
    }

    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      const byPointsMatch = sanitizeNonNumericIcon(store?.byPoints.get(numeric)?.icon);
      return byPointsMatch ?? PRICE_TIER_FALLBACK_ICON;
    }

    const rawIcon = sanitizeNonNumericIcon(trimmed);
    if (rawIcon) {
      return rawIcon;
    }
  }

  return PRICE_TIER_FALLBACK_ICON;
}

/**
 * L2 Dual-display formatter (Icon + numeric points).
 * zh-CN: "🍬 16积分" | en-US: "🍬 16 Pts"
 */
export function formatPriceTierWithPoints(
  points: number,
  locale: string,
  directIcon?: string | null
): string {
  const icon = formatPriceTierIconOnly(points, directIcon);
  if (locale.startsWith('en')) {
    return `${icon} ${points} Pts`;
  }
  return `${icon} ${points}积分`;
}

/**
 * Always order price tiers strictly by underlying points ascending.
 */
export function sortPriceTiersAsc<T extends { points: number }>(tiers: readonly T[]): T[] {
  return [...tiers].sort((a, b) => a.points - b.points);
}
