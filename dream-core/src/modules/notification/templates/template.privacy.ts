/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { BusinessView } from '../notification.types.js';

const FINANCE_FIELD_KEYS = new Set<string>([
  'price',
  'tierPoints',
  'priceTierIcon',
  'totalPoints',
  'cashDuePoints',
  'unitPrice',
  'unitPricePoints',
  'newTierPoints',
  'oldTierPoints',
  'isFullyPrePooled',
  'refundPoints',
  'deductedPoints',
  'totalPoolPoints',
]);

const GROUP_PRIVACY_KEYS = new Set<string>([
  'classSize',
  'remainingSeats',
  'otherStudents',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeValue(
  value: unknown,
  stripFinance: boolean,
  stripPetName: boolean,
  stripGroupPrivacy: boolean
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) =>
      sanitizeValue(item, stripFinance, stripPetName, stripGroupPrivacy)
    );
  }
  if (!isPlainObject(value)) {
    return value;
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (stripFinance && FINANCE_FIELD_KEYS.has(key)) {
      continue;
    }
    if (stripGroupPrivacy && GROUP_PRIVACY_KEYS.has(key)) {
      continue;
    }
    if (stripPetName && (key === 'petName' || key === 'studentPetName')) {
      continue;
    }
    result[key] = sanitizeValue(entry, stripFinance, stripPetName, stripGroupPrivacy);
  }
  return result;
}

/**
 * Enforces view-level privacy rules on a notification template payload before interpolation:
 * - TEACHER: strips all finance fields and student pet names
 * - MONITOR / GROUP_MASTER / ADMIN: strips student pet names
 * - PARENT + isGroupClass: strips all finance fields, classSize, remainingSeats, and otherStudents
 */
export function sanitizePayloadForView<T extends object>(
  businessView: BusinessView,
  isGroupClass: boolean,
  payload: T
): T {
  const stripFinance =
    businessView === 'TEACHER' || (businessView === 'PARENT' && isGroupClass);
  const stripPetName = businessView !== 'PARENT' || isGroupClass;
  const stripGroupPrivacy = businessView === 'PARENT' && isGroupClass;

  return sanitizeValue(
    payload,
    stripFinance,
    stripPetName,
    stripGroupPrivacy
  ) as T;
}
