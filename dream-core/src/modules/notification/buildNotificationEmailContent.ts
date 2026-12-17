/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { CONTROLLED_TAG_REGISTRY } from './ControlledTagRegistry.js';
import type { NotificationRecord } from './notification.types.js';
import { orderBilingualParagraphs } from './NotificationCenterService.js';
import {
  parseNotificationBody,
  type NotificationTextSpan,
} from './parseNotificationBody.js';
import { getLocaleCatalog } from './templates/template.formatters.js';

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

function renderSpansHtml(spans: NotificationTextSpan[]): string {
  return spans
    .map((span) => {
      const safeText = escapeHtml(span.text).replace(/\n/g, '<br />');
      return span.bold
        ? `<strong style="color:#0f172a;font-weight:700;">${safeText}</strong>`
        : safeText;
    })
    .join('');
}

function renderSpansText(spans: NotificationTextSpan[]): string {
  return spans.map((span) => span.text).join('');
}

function renderLanguageSectionHtml(rawBody: string): string {
  const parsed = parseNotificationBody(rawBody);
  const parts: string[] = [];

  for (const paragraph of parsed.paragraphs) {
    parts.push(
      `<p style="margin:0 0 12px 0;line-height:1.6;color:#1e293b;">${renderSpansHtml(paragraph)}</p>`
    );
  }

  if (parsed.bullets.length > 0) {
    const items = parsed.bullets
      .map(
        (bullet) =>
          `<li style="margin:0 0 6px 0;line-height:1.5;color:#334155;">${renderSpansHtml(bullet)}</li>`
      )
      .join('');
    parts.push(
      `<ul style="margin:0 0 14px 0;padding-left:20px;list-style-type:disc;">${items}</ul>`
    );
  }

  return parts.join('');
}

function renderLanguageSectionText(rawBody: string): string {
  const parsed = parseNotificationBody(rawBody);
  const lines: string[] = [];

  for (const paragraph of parsed.paragraphs) {
    lines.push(renderSpansText(paragraph));
  }
  for (const bullet of parsed.bullets) {
    lines.push(`- ${renderSpansText(bullet)}`);
  }

  return lines.join('\n');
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

  const zhCatalog = getLocaleCatalog('zh');
  const enCatalog = getLocaleCatalog('en');

  const tagLabel =
    primaryLanguage === 'en'
      ? CONTROLLED_TAG_REGISTRY[record.controlledTag]?.labelEn ?? enCatalog.tags[record.controlledTag]
      : zhCatalog.tags[record.controlledTag] ?? CONTROLLED_TAG_REGISTRY[record.controlledTag]?.labelEn;

  const orderedFooter =
    primaryLanguage === 'en'
      ? [enCatalog.emailFooter, zhCatalog.emailFooter]
      : [zhCatalog.emailFooter, enCatalog.emailFooter];

  const nonEmptyParagraphs = orderedParagraphs.filter((item) => Boolean(item && item.trim()));

  const textSections = nonEmptyParagraphs.map(renderLanguageSectionText);
  const guidanceText = orderedFooter.map((f) => f.appGuidance).join('\n');
  const signOffText = orderedFooter.map((f) => f.teamSignOff).join('\n');
  const text = [...textSections, guidanceText, signOffText].filter(Boolean).join('\n\n');

  const tagPillHtml = tagLabel
    ? `<div style="margin:0 0 14px 0;"><span style="display:inline-block;padding:4px 10px;border-radius:9999px;background-color:#f1f5f9;color:#334155;font-size:12px;font-weight:600;">${escapeHtml(tagLabel)}</span></div>`
    : '';

  const bodySectionsHtml = nonEmptyParagraphs
    .map(renderLanguageSectionHtml)
    .join('<hr style="border:0;border-top:1px solid #e2e8f0;margin:16px 0;" />');

  const guidanceHtml = `<div style="margin:18px 0 14px 0;padding:12px 14px;border-radius:10px;background-color:#f8fafc;border:1px solid #e2e8f0;">${orderedFooter
    .map(
      (f, idx) =>
        `<p style="margin:${idx === 0 ? '0 0 4px 0' : '0'};font-size:13px;line-height:1.5;color:#475569;">${escapeHtml(f.appGuidance)}</p>`
    )
    .join('')}</div>`;

  const signOffHtml = `<div style="margin:12px 0 0 0;font-size:13px;line-height:1.5;color:#64748b;">${orderedFooter
    .map((f) => `<div>${escapeHtml(f.teamSignOff)}</div>`)
    .join('')}</div>`;

  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;padding:16px;">${tagPillHtml}${bodySectionsHtml}${guidanceHtml}${signOffHtml}</div>`;

  return { subject, html, text };
}
