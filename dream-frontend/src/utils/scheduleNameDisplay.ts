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
 * Formats a group class name for compact 2-row calendar grid cells as `G-Name`.
 * Strips any existing leading `G-`/`g-`, slices by Unicode code points to at most
 * `maxNameChars` (default 8, so max 10 chars total including `G-`).
 */
export function formatGroupGridLabel(
  raw: string | null | undefined,
  maxNameChars = 8
): string {
  if (!raw) return 'G';
  const stripped = raw.trim().replace(/^[gG]-/, '').trim();
  if (!stripped || maxNameChars <= 0) return 'G';
  return `G-${Array.from(stripped).slice(0, maxNameChars).join('')}`;
}

/**
 * Formats a group class name for calendar grid cells as `G-Name` without hard length slicing.
 * Strips any existing leading `G-`/`g-` so wide screens reveal the full name while narrow
 * mobile cells clip cleanly via CSS `overflow-hidden`.
 */
export function formatGroupGridFullLabel(raw: string | null | undefined): string {
  if (!raw) return 'G';
  const stripped = raw.trim().replace(/^[gG]-/, '').trim();
  if (!stripped) return 'G';
  return `G-${stripped}`;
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
 * Non-CJK names auto-clip cleanly by cell width with zero ellipsis.
 */
export function getTeacherCellNameClasses(raw: string | null | undefined): string {
  return containsCjkChars(raw)
    ? 'text-[9px] leading-[10px] line-clamp-2 break-all'
    : 'text-[10px] leading-none overflow-hidden whitespace-nowrap text-clip';
}
