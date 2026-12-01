/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import type {
  PrivacyScanResult,
  PrivacyScanStudentIdentity,
} from './courseware.types.js';

const CN_PHONE_REGEX = /(?:\+?86[-\s]?)?1[3-9]\d{9}\b/;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const CONSECUTIVE_DIGITS_REGEX = /\d{7,}/;
const WECHAT_ID_REGEX =
  /(?:wxid_[a-zA-Z0-9_-]{4,}|(?:wechat|wx|\u5fae\u4fe1\u53f7?)\s*[:\uff1a]?\s*[a-zA-Z0-9_-]{5,})/i;

const CHINESE_SUBSTRING_REGEX = /[\u4e00-\u9fff]{2,}/g;
const ASCII_WORD_ONLY_REGEX = /^[A-Za-z0-9_]+(?:\s+[A-Za-z0-9_]+)*$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Scans class learning progress `processNote` text for blocked contact info
 * (CN phone, email, >=7 consecutive digits, WeChat IDs) and student PII names.
 */
export class ProcessNotePrivacyScanner {
  /**
   * Validates `processNote` against hard-blocked contact patterns and class student identities.
   * Throws `400 PROCESS_NOTE_CONTACT_BLOCKED` on contact leaks, or
   * `409 PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED` with `{ matchedWords }` if unconfirmed.
   */
  scan(
    processNote: string,
    students: PrivacyScanStudentIdentity[],
    confirmMatchedWords?: string[]
  ): PrivacyScanResult {
    if (!processNote || processNote.trim().length === 0) {
      return { matchedWords: [], privacyConfirmOverride: false };
    }

    if (
      CN_PHONE_REGEX.test(processNote) ||
      EMAIL_REGEX.test(processNote) ||
      CONSECUTIVE_DIGITS_REGEX.test(processNote) ||
      WECHAT_ID_REGEX.test(processNote)
    ) {
      throw new ApiError(
        'Process note must not contain phone numbers, emails, WeChat IDs, or long numeric identifiers',
        400,
        'PROCESS_NOTE_CONTACT_BLOCKED'
      );
    }

    const matchedSet = new Set<string>();

    for (const student of students) {
      if (student.realName) {
        const chineseParts = student.realName.match(CHINESE_SUBSTRING_REGEX) ?? [];
        for (const part of chineseParts) {
          if (processNote.includes(part)) {
            matchedSet.add(part);
          }
        }
      }

      const latinCandidates = [student.englishName, student.nickname];
      for (const candidate of latinCandidates) {
        const trimmed = candidate?.trim();
        if (!trimmed || trimmed.length < 2) {
          continue;
        }

        if (ASCII_WORD_ONLY_REGEX.test(trimmed)) {
          const wordRegex = new RegExp(`\\b${escapeRegExp(trimmed)}\\b`, 'i');
          if (wordRegex.test(processNote)) {
            matchedSet.add(trimmed);
          }
        } else {
          if (processNote.toLowerCase().includes(trimmed.toLowerCase())) {
            matchedSet.add(trimmed);
          }
        }
      }
    }

    const matchedWords = Array.from(matchedSet);
    if (matchedWords.length === 0) {
      return { matchedWords: [], privacyConfirmOverride: false };
    }

    const confirmedSet = new Set(
      (confirmMatchedWords ?? []).map((word) => word.trim().toLowerCase()).filter(Boolean)
    );
    const unconfirmed = matchedWords.filter(
      (word) => !confirmedSet.has(word.trim().toLowerCase())
    );

    if (unconfirmed.length > 0) {
      throw new ApiError(
        'Process note mentions student name/nickname and requires confirmation',
        409,
        'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
        { matchedWords }
      );
    }

    return {
      matchedWords,
      privacyConfirmOverride: true,
    };
  }
}
