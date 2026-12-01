/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

const REDACTED_PLACEHOLDER = '[REDACTED]';

const EXACT_SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'secret',
  'key',
  'authorization',
  'cookie',
  'credential',
]);

const SENSITIVE_SUFFIXES = [
  'password',
  'passwordhash',
  'token',
  'secret',
  'credential',
  'credentials',
  'authorization',
  'cookie',
  'apikey',
  'accesskey',
  'secretkey',
  'privatekey',
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  if (EXACT_SENSITIVE_KEYS.has(normalized)) {
    return true;
  }
  return SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

function areValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!areValuesEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }

  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every(
    (k) => Object.prototype.hasOwnProperty.call(objB, k) && areValuesEqual(objA[k], objB[k])
  );
}

function redactValueIfSensitive(key: string, value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (isSensitiveKey(key)) {
    return REDACTED_PLACEHOLDER;
  }
  return value;
}

export interface AuditFieldDiff {
  beforeState: Record<string, unknown>;
  afterState: Record<string, unknown>;
}

/**
 * Computes field-level audit diffs while redacting sensitive credential fields.
 */
export class AuditHelper {
  /**
   * Returns `{ beforeState, afterState }` containing only fields whose values changed,
   * with sensitive keys (`password`, `token`, `secret`, `key`, `authorization`, `cookie`, `credential`) redacted.
   */
  static computeFieldDiff(
    beforeObj: Record<string, unknown>,
    afterObj: Record<string, unknown>
  ): AuditFieldDiff {
    const beforeState: Record<string, unknown> = {};
    const afterState: Record<string, unknown> = {};

    const allKeys = new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]);
    for (const key of allKeys) {
      const hasBefore = Object.prototype.hasOwnProperty.call(beforeObj, key);
      const hasAfter = Object.prototype.hasOwnProperty.call(afterObj, key);
      const valBefore = hasBefore ? beforeObj[key] : undefined;
      const valAfter = hasAfter ? afterObj[key] : undefined;

      if (hasBefore === hasAfter && areValuesEqual(valBefore, valAfter)) {
        continue;
      }

      if (hasBefore && valBefore !== undefined) {
        beforeState[key] = redactValueIfSensitive(key, valBefore);
      }
      if (hasAfter && valAfter !== undefined) {
        afterState[key] = redactValueIfSensitive(key, valAfter);
      }
    }

    return { beforeState, afterState };
  }
}
