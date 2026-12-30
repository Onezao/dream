/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

const CJK_REGEX = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;

/**
 * Slices a display name by Unicode code points so surrogate pairs are never split.
 * Returns empty string for nullish or whitespace-only input.
 */
export function formatGridShortName(
  raw: string | null | undefined,
  maxChars = 5
): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (maxChars <= 0) return '';
  return Array.from(trimmed).slice(0, maxChars).join('');
}

/**
 * True when the string contains any CJK ideograph, kana, or Hangul character.
 * Used to apply compact 2-line wrapping on teacher names inside tight calendar cells.
 */
export function containsCjkChars(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return CJK_REGEX.test(raw);
}

/**
 * Returns Tailwind classes for teacher name display inside 1v1 schedule cells.
 * CJK names wrap cleanly up to 2 lines without expanding row height.
 */
export function getTeacherCellNameClasses(raw: string | null | undefined): string {
  return containsCjkChars(raw)
    ? 'text-[9px] leading-[10px] line-clamp-2 break-all'
    : 'text-[11px] leading-none truncate';
}
