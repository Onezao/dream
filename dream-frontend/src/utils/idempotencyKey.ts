/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

function fnv1a32(input: string, seed: number, prime: number, reverse = false): number {
  let hash = seed >>> 0;
  if (reverse) {
    for (let index = input.length - 1; index >= 0; index -= 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, prime) >>> 0;
    }
  } else {
    for (let index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, prime) >>> 0;
    }
  }
  return hash >>> 0;
}

function toHex8(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

/**
 * Builds a deterministic, URL- and Zod-safe idempotency key guaranteed to stay
 * within `[6, 64]` characters (max `12 + 1 + 24 = 37` chars) regardless of input length.
 */
export function buildIdempotencyKey(
  prefix: string,
  parts: ReadonlyArray<string | number | null | undefined>,
): string {
  const safePrefix = prefix.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'idk';
  const canonicalPayload = parts.map((part) => String(part ?? '')).join('|');
  const h1 = fnv1a32(canonicalPayload, 0x811c9dc5, 0x01000193, false);
  const h2 = fnv1a32(canonicalPayload, 0x050c5d1f, 0x85ebca6b, true);
  const h3 = fnv1a32(`${safePrefix}:${canonicalPayload.length}:${canonicalPayload}`, 0x9e3779b9, 0xc2b2ae35, false);
  return `${safePrefix}_${toHex8(h1)}${toHex8(h2)}${toHex8(h3)}`;
}
