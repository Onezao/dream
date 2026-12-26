/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { getPrivateReadUrl } from '../api/file';
import type { RoleScopedStudentDto } from '../api/students';

export type ContactValidationError = 'required' | 'length' | null;

/**
 * Resolves the displayable contact string (`contactInfo` or legacy `trialContact`)
 * for non-teacher student profiles. Never exposes fields absent from TeacherStudentDto.
 */
export function resolveStudentContact(student: RoleScopedStudentDto | null | undefined): string {
  if (!student) {
    return '';
  }
  if ('contactInfo' in student && typeof student.contactInfo === 'string' && student.contactInfo.trim()) {
    return student.contactInfo.trim();
  }
  if ('trialContact' in student && typeof student.trialContact === 'string' && student.trialContact.trim()) {
    return student.trialContact.trim();
  }
  return '';
}

/**
 * Validates required contact info length (3–64 characters after trim).
 */
export function validateContactInfo(raw: string): ContactValidationError {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'required';
  }
  if (trimmed.length < 3 || trimmed.length > 64) {
    return 'length';
  }
  return null;
}

/**
 * Resolves a directly renderable public URL for a student's avatar without calling
 * the private `/files/read-url` endpoint (`student_avatar` is a public asset).
 * Prefers `student.avatarUrl` when present; otherwise accepts only an already-valid `http(s)` URL.
 */
export function resolvePublicStudentAvatarUrl(
  student:
    | (Pick<RoleScopedStudentDto, 'avatarKey'> & { avatarUrl?: string | null })
    | null
    | undefined
): string {
  if (!student) {
    return '';
  }
  const directUrl = typeof student.avatarUrl === 'string' ? student.avatarUrl.trim() : '';
  if (/^https?:\/\//i.test(directUrl)) {
    return directUrl;
  }
  const keyOrUrl = typeof student.avatarKey === 'string' ? student.avatarKey.trim() : '';
  if (/^https?:\/\//i.test(keyOrUrl)) {
    return keyOrUrl;
  }
  return '';
}

/**
 * Fetches a short-lived signed read URL for a student's private ClassIn QR image.
 */
export async function fetchStudentClassinQrReadUrl(
  key: string,
  studentId: string
): Promise<string> {
  const res = await getPrivateReadUrl({
    key,
    resourceType: 'student_classin_qr',
    resourceId: studentId,
  });
  return res.readUrl;
}

/**
 * Copies text to the system clipboard with a textarea fallback for headless/non-secure contexts.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) {
    return false;
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback.
  }

  if (typeof document === 'undefined') {
    return false;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.className = 'sr-only';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}
