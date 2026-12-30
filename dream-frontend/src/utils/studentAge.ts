/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

type AgeTranslateFn = (key: string, params?: Record<string, unknown>) => string;

/**
 * Formats a student's age for display.
 * Age `0` represents a confidential/private age (`保密` / `Private`).
 * Returns an empty string when age is nullish or not a finite number.
 */
export function formatStudentAge(
  age: number | null | undefined,
  t: AgeTranslateFn,
  labelKey = 'students.ageYears'
): string {
  if (age === null || age === undefined || !Number.isFinite(age)) {
    return '';
  }
  if (age === 0) {
    return t('students.agePrivate');
  }
  return t(labelKey, { age });
}
