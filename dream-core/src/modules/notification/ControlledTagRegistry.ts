/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';

/**
 * Controlled notification tag codes aligned with GLOSSARY.md §4.1.
 * No free-form tag strings are permitted across the platform.
 */
export const CONTROLLED_NOTIFICATION_TAGS = [
  'LESSON_CHANGE',
  'SCHEDULE_CONFLICT',
  'CLASS_REMINDER',
  'ATTENDANCE_ALERT',
  'RENEWAL_REMINDER',
  'REFUND_NOTICE',
  'TRANSFER_URGENT',
  'SALARY_RECONCILE',
  'CLASS_COLLABORATION',
  'SYSTEM_SECURITY',
] as const;

export type ControlledNotificationTag = (typeof CONTROLLED_NOTIFICATION_TAGS)[number];

export interface ControlledTagMetadata {
  code: ControlledNotificationTag;
  labelEn: string;
  i18nKey: string;
}

export const CONTROLLED_TAG_REGISTRY: Record<ControlledNotificationTag, ControlledTagMetadata> = {
  LESSON_CHANGE: {
    code: 'LESSON_CHANGE',
    labelEn: '[Course Change]',
    i18nKey: 'notification.tags.LESSON_CHANGE',
  },
  SCHEDULE_CONFLICT: {
    code: 'SCHEDULE_CONFLICT',
    labelEn: '[Schedule Conflict]',
    i18nKey: 'notification.tags.SCHEDULE_CONFLICT',
  },
  CLASS_REMINDER: {
    code: 'CLASS_REMINDER',
    labelEn: '[Class Reminder]',
    i18nKey: 'notification.tags.CLASS_REMINDER',
  },
  ATTENDANCE_ALERT: {
    code: 'ATTENDANCE_ALERT',
    labelEn: '[Attendance Alert]',
    i18nKey: 'notification.tags.ATTENDANCE_ALERT',
  },
  RENEWAL_REMINDER: {
    code: 'RENEWAL_REMINDER',
    labelEn: '[Renewal Notice]',
    i18nKey: 'notification.tags.RENEWAL_REMINDER',
  },
  REFUND_NOTICE: {
    code: 'REFUND_NOTICE',
    labelEn: '[Refund Notice]',
    i18nKey: 'notification.tags.REFUND_NOTICE',
  },
  TRANSFER_URGENT: {
    code: 'TRANSFER_URGENT',
    labelEn: '[Transfer Notice]',
    i18nKey: 'notification.tags.TRANSFER_URGENT',
  },
  SALARY_RECONCILE: {
    code: 'SALARY_RECONCILE',
    labelEn: '[Payout Notice]',
    i18nKey: 'notification.tags.SALARY_RECONCILE',
  },
  CLASS_COLLABORATION: {
    code: 'CLASS_COLLABORATION',
    labelEn: '[Learning Sync]',
    i18nKey: 'notification.tags.CLASS_COLLABORATION',
  },
  SYSTEM_SECURITY: {
    code: 'SYSTEM_SECURITY',
    labelEn: '[Account Security]',
    i18nKey: 'notification.tags.SYSTEM_SECURITY',
  },
};

const CONTROLLED_TAG_SET = new Set<string>(CONTROLLED_NOTIFICATION_TAGS);

/**
 * Validates that a notification tag belongs to the GLOSSARY.md §4.1 controlled dictionary.
 * Throws `ApiError(400, 'INVALID_CONTROLLED_TAG')` if unregistered.
 */
export function assertControlledTag(tag: string): ControlledNotificationTag {
  if (!CONTROLLED_TAG_SET.has(tag)) {
    throw new ApiError(
      `Invalid controlled notification tag: ${tag}`,
      400,
      'INVALID_CONTROLLED_TAG'
    );
  }
  return tag as ControlledNotificationTag;
}

/**
 * Checks whether a string is a valid controlled notification tag.
 */
export function isControlledTag(tag: string): tag is ControlledNotificationTag {
  return CONTROLLED_TAG_SET.has(tag);
}
