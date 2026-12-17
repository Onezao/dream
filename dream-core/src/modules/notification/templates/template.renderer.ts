/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  formatIsoWeekRange,
  formatLessonSchedule,
  formatPricePoints,
  formatStudentName,
  getLocaleCatalog,
} from './template.formatters.js';
import { sanitizePayloadForView } from './template.privacy.js';
import type {
  NotificationTemplateKey,
  PriceDisplayInput,
  RenderedNotificationContent,
  RenderNotificationInput,
  ScheduleDisplayInput,
  StudentDisplayInput,
  TemplateLocale,
} from './template.types.js';

interface TemplateBulletDef {
  key: string;
  label: string;
  value: string;
}

interface TemplateEntryDef {
  title: string;
  summary: string;
  lead: string;
  bullets: TemplateBulletDef[];
  actionLabel: string;
  emailSubject: string;
}

const PLACEHOLDER_REGEX = /\{\{([a-zA-Z0-9_]+)\}\}/g;

function truncateSummary(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function lookupEnum(
  dict: Record<string, string>,
  rawCode: unknown
): string {
  if (typeof rawCode !== 'string' || !rawCode.trim()) {
    return '';
  }
  const code = rawCode.trim();
  return dict[code] ?? code;
}

function buildContext(
  sanitized: Record<string, unknown>,
  locale: TemplateLocale
): Record<string, string> {
  const catalog = getLocaleCatalog(locale);
  const vars: Record<string, string> = {};

  for (const [key, value] of Object.entries(sanitized)) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) {
        vars[key] = trimmed;
      }
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      vars[key] = String(value);
    }
  }

  const studentName = formatStudentName(
    sanitized.student as StudentDisplayInput | undefined,
    locale
  );
  if (studentName) {
    vars.studentName = studentName;
  }

  const oldStudentName = formatStudentName(
    sanitized.oldStudent as StudentDisplayInput | undefined,
    locale
  );
  if (oldStudentName) {
    vars.oldStudentName = oldStudentName;
  }

  const newStudentName = formatStudentName(
    sanitized.newStudent as StudentDisplayInput | undefined,
    locale
  );
  if (newStudentName) {
    vars.newStudentName = newStudentName;
  }

  const className = typeof sanitized.className === 'string' ? sanitized.className.trim() : '';
  const targetName = className || studentName;
  if (targetName) {
    vars.targetName = targetName;
  }

  const scheduleText = formatLessonSchedule(
    sanitized.schedule as ScheduleDisplayInput | undefined,
    locale
  );
  if (scheduleText) {
    vars.scheduleText = scheduleText;
  }

  const oldScheduleText = formatLessonSchedule(
    sanitized.oldSchedule as ScheduleDisplayInput | undefined,
    locale
  );
  if (oldScheduleText) {
    vars.oldScheduleText = oldScheduleText;
  }

  const newScheduleText = formatLessonSchedule(
    sanitized.newSchedule as ScheduleDisplayInput | undefined,
    locale
  );
  if (newScheduleText) {
    vars.newScheduleText = newScheduleText;
  }

  const priceText = formatPricePoints(
    sanitized.price as PriceDisplayInput | undefined,
    locale
  );
  if (priceText) {
    vars.priceText = priceText;
  }

  const weekRangeText = formatIsoWeekRange(
    typeof sanitized.isoWeekCode === 'string' ? sanitized.isoWeekCode : undefined,
    locale
  );
  if (weekRangeText) {
    vars.weekRangeText = weekRangeText;
  }

  const responsibilityText = lookupEnum(
    catalog.enums.responsibility,
    sanitized.responsibility
  );
  if (responsibilityText) {
    vars.responsibilityText = responsibilityText;
  }

  const scheduleModeText = lookupEnum(
    catalog.enums.scheduleMode,
    sanitized.scheduleMode
  );
  if (scheduleModeText) {
    vars.scheduleModeText = scheduleModeText;
  }

  const conflictTypeText = lookupEnum(
    catalog.enums.conflictType,
    sanitized.conflictType
  );
  if (conflictTypeText) {
    vars.conflictTypeText = conflictTypeText;
  }

  const exceptionTypeText = lookupEnum(
    catalog.enums.attendanceException,
    sanitized.exceptionType
  );
  if (exceptionTypeText) {
    vars.exceptionTypeText = exceptionTypeText;
  }

  const dissolveReasonText = lookupEnum(
    catalog.enums.dissolveReason,
    sanitized.dissolveReason
  );
  if (dissolveReasonText) {
    vars.dissolveReasonText = dissolveReasonText;
  }

  if (typeof sanitized.subCancelled === 'boolean') {
    vars.subCancelledText = sanitized.subCancelled
      ? catalog.enums.booleanYesNo.YES
      : catalog.enums.booleanYesNo.NO;
  }

  return vars;
}

function interpolateText(template: string, vars: Record<string, string>): string {
  return template
    .replace(PLACEHOLDER_REGEX, (_match, key: string) => vars[key] ?? '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function interpolateBulletValue(
  template: string,
  vars: Record<string, string>
): string | null {
  let hasMissing = false;
  const rendered = template.replace(PLACEHOLDER_REGEX, (_match, key: string) => {
    const val = vars[key];
    if (!val) {
      hasMissing = true;
      return '';
    }
    return val;
  });

  if (hasMissing) {
    return null;
  }

  const trimmed = rendered.trim();
  if (!trimmed || trimmed === '-' || trimmed === 'null' || trimmed === 'undefined') {
    return null;
  }
  return trimmed;
}

function renderForLocale(
  templateKey: NotificationTemplateKey,
  sanitized: Record<string, unknown>,
  locale: TemplateLocale
): {
  title: string;
  summary: string;
  body: string;
  actionLabel: string;
  emailSubject: string;
} {
  const catalog = getLocaleCatalog(locale);
  const entry = catalog.templates[templateKey] as TemplateEntryDef;
  const vars = buildContext(sanitized, locale);

  const title = interpolateText(entry.title, vars);
  const rawSummary = entry.summary
    .split(' · ')
    .map((segment) => interpolateText(segment, vars))
    .filter((segment) => segment.length > 0 && !segment.endsWith(':'))
    .join(' · ');
  const summary = truncateSummary(rawSummary || title, locale === 'zh' ? 60 : 140);

  const lead = interpolateText(entry.lead, vars);
  const colon = locale === 'zh' ? '\uFF1A' : ': ';
  const renderedBullets: string[] = [];

  for (const bullet of entry.bullets) {
    const value = interpolateBulletValue(bullet.value, vars);
    if (value !== null) {
      renderedBullets.push(`- **${bullet.label}**${colon}${value}`);
    }
  }

  const body =
    renderedBullets.length > 0 ? `${lead}\n${renderedBullets.join('\n')}` : lead;

  const actionLabel = interpolateText(entry.actionLabel, vars);
  const emailSubject = interpolateText(entry.emailSubject, vars)
    .replace(/[:\uFF1A]\s*$/, '')
    .trim();

  return {
    title,
    summary,
    body,
    actionLabel,
    emailSubject,
  };
}

/**
 * Renders a centralized bilingual notification template with view-based privacy stripping,
 * silent omission of empty bullets, and summary length enforcement.
 */
export function renderNotificationTemplate<K extends NotificationTemplateKey>(
  input: RenderNotificationInput<K>
): RenderedNotificationContent {
  const sanitized = sanitizePayloadForView(
    input.businessView,
    Boolean(input.isGroupClass),
    input.payload as object
  ) as Record<string, unknown>;

  const zh = renderForLocale(input.templateKey, sanitized, 'zh');
  const en = renderForLocale(input.templateKey, sanitized, 'en');

  return {
    titleZh: zh.title,
    titleEn: en.title,
    summaryZh: zh.summary,
    summaryEn: en.summary,
    bodyZh: zh.body,
    bodyEn: en.body,
    actionLabelZh: zh.actionLabel,
    actionLabelEn: en.actionLabel,
    emailSubjectZh: zh.emailSubject,
    emailSubjectEn: en.emailSubject,
  };
}
