/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';
import {
  NotificationMapper,
  orderBilingualParagraphs,
  type AuthAccountPort,
  type NotificationRecord,
} from '@topeetop/dream-core';

export const SendNotificationEmailPayloadSchema = z.object({
  notificationId: z.string().trim().min(1).max(12),
  recipientAccountId: z.string().trim().min(1).max(12).optional(),
});

export type SendNotificationEmailPayload = z.infer<typeof SendNotificationEmailPayloadSchema>;

export interface NotificationEmailSenderPort {
  sendEmail(to: string, subject: string, html: string, text?: string): Promise<unknown>;
}

export interface SendNotificationEmailDeps {
  notificationMapper?: Pick<NotificationMapper, 'findById'> | null;
  authAccountPort?: Pick<AuthAccountPort, 'findByIds'> | null;
  emailSender?: NotificationEmailSenderPort | null;
}

export interface SendNotificationEmailResult {
  sent: boolean;
  skippedReason?: string;
  notificationId: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatParagraphHtml(paragraph: string): string {
  return `<p style="margin:0 0 12px 0;line-height:1.6;color:#1e293b;">${escapeHtml(paragraph).replace(/\n/g, '<br />')}</p>`;
}

function buildEmailContent(record: NotificationRecord): {
  subject: string;
  html: string;
  text: string;
} {
  const { primaryLanguage, orderedParagraphs } = orderBilingualParagraphs(
    record.businessView,
    record.bodyZh,
    record.bodyEn
  );
  const subject =
    primaryLanguage === 'en'
      ? record.emailSubjectEn || record.titleEn
      : record.emailSubjectZh || record.titleZh;
  const text = orderedParagraphs.filter(Boolean).join('\n\n');
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;padding:16px;">${orderedParagraphs
    .filter(Boolean)
    .map(formatParagraphHtml)
    .join('')}</div>`;
  return { subject, html, text };
}

/**
 * Creates the TaskRelay RUN_ONCE handler for `POST /internal/jobs/send-notification-email`.
 */
export function createSendNotificationEmailHandler(deps: SendNotificationEmailDeps = {}) {
  return async (
    payload: SendNotificationEmailPayload
  ): Promise<SendNotificationEmailResult> => {
    const mapper = deps.notificationMapper;
    if (!mapper) {
      console.warn(
        '[SendNotificationEmail] notificationMapper is not initialized; skipping email dispatch.'
      );
      return {
        sent: false,
        skippedReason: 'MAPPER_NOT_INITIALIZED',
        notificationId: payload.notificationId,
      };
    }

    const record = await mapper.findById(payload.notificationId);
    if (!record || !record.sendEmail) {
      console.warn(
        `[SendNotificationEmail] Notification ${payload.notificationId} missing or sendEmail=false; skipping.`
      );
      return {
        sent: false,
        skippedReason: 'NOT_FOUND_OR_EMAIL_DISABLED',
        notificationId: payload.notificationId,
      };
    }

    if (!deps.authAccountPort) {
      console.warn(
        `[SendNotificationEmail] authAccountPort is not configured; skipping email for ${record.id}.`
      );
      return {
        sent: false,
        skippedReason: 'AUTH_ACCOUNT_PORT_NOT_CONFIGURED',
        notificationId: record.id,
      };
    }

    const accounts = await deps.authAccountPort.findByIds([record.recipientAccountId]);
    const account = accounts.get(record.recipientAccountId);
    if (
      !account ||
      !account.email ||
      !account.emailConfirmedAt ||
      account.accountStatus === 'DEACTIVATED'
    ) {
      console.warn(
        `[SendNotificationEmail] Account ${record.recipientAccountId} has no confirmed active email; skipping ${record.id}.`
      );
      return {
        sent: false,
        skippedReason: 'NO_CONFIRMED_EMAIL',
        notificationId: record.id,
      };
    }

    if (!deps.emailSender) {
      console.warn(
        `[SendNotificationEmail] emailSender is not configured; skipping email for ${record.id}.`
      );
      return {
        sent: false,
        skippedReason: 'EMAIL_SENDER_NOT_CONFIGURED',
        notificationId: record.id,
      };
    }

    const { subject, html, text } = buildEmailContent(record);
    await deps.emailSender.sendEmail(account.email, subject, html, text);

    return {
      sent: true,
      notificationId: record.id,
    };
  };
}
