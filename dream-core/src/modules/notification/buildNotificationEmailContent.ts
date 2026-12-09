/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { NotificationRecord } from './notification.types.js';
import { orderBilingualParagraphs } from './NotificationCenterService.js';

/**
 * Escapes HTML-significant characters (`& < > " '`) for safe inline rendering.
 */
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders one bilingual paragraph as an inline-styled `<p>` block, preserving newlines as `<br />`.
 */
function formatParagraphHtml(paragraph: string): string {
  return `<p style="margin:0 0 12px 0;line-height:1.6;color:#1e293b;">${escapeHtml(paragraph).replace(/\n/g, '<br />')}</p>`;
}

/**
 * Builds the bilingual email subject/html/text payload for a persisted notification record.
 * Language ordering follows `orderBilingualParagraphs` (TEACHER is English-first; others Chinese-first).
 */
export function buildNotificationEmailContent(record: NotificationRecord): {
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
