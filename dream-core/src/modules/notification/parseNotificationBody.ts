/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface NotificationTextSpan {
  text: string;
  bold: boolean;
}

export interface ParsedNotificationBody {
  paragraphs: NotificationTextSpan[][];
  bullets: NotificationTextSpan[][];
}

/**
 * Splits a single line on `**...**` bold markers without regex backtracking.
 * Unmatched `**` markers are preserved as literal plain text.
 */
export function parseInlineBold(line: string): NotificationTextSpan[] {
  const segments = line.split(/\*\*([^*]+)\*\*/g);
  const spans: NotificationTextSpan[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    if (!segments[i]) {
      continue;
    }
    spans.push({ text: segments[i], bold: i % 2 === 1 });
  }
  return spans;
}

/**
 * Parses a lightweight notification body into lead paragraphs and `- ` bullet items.
 * Backward-compatible with legacy plain-text bodies (returns paragraphs with empty bullets).
 */
export function parseNotificationBody(raw: string): ParsedNotificationBody {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const paragraphs: NotificationTextSpan[][] = [];
  const bullets: NotificationTextSpan[][] = [];

  for (const line of lines) {
    if (line.startsWith('- ')) {
      const bulletContent = line.slice(2).trim();
      if (bulletContent) {
        bullets.push(parseInlineBold(bulletContent));
      }
    } else {
      paragraphs.push(parseInlineBold(line));
    }
  }

  return { paragraphs, bullets };
}
