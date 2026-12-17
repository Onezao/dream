/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  CalloutTone,
  HelpBlock,
  HelpFrontmatter,
  HelpInlineSpan,
  HelpRole,
  HelpSection,
  ParsedHelpDocument,
} from '../types/help';
import { parseFlowchartBlock } from './helpFlowchartParser';

export interface MarkdownParseOptions {
  isPermanentPrimary?: boolean;
}

const VALID_ROLES = new Set<HelpRole>(['parent', 'teacher', 'monitor', 'admin']);

function slugify(title: string, index: number): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii ? `sec-${index}-${ascii}` : `sec-${index}`;
}

function parseFrontmatter(raw: string): {
  frontmatter: HelpFrontmatter;
  body: string;
} {
  const defaultMeta: HelpFrontmatter = {
    title: '',
    subtitle: '',
    role: 'parent',
    sourcePrd: '',
    sourceSections: [],
  };

  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: defaultMeta, body: raw };
  }

  const yamlBlock = match[1];
  const body = match[2];
  const meta: HelpFrontmatter = { ...defaultMeta };

  for (const rawLine of yamlBlock.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim();

    if (key === 'title') meta.title = val.replace(/^["']|["']$/g, '');
    else if (key === 'subtitle') meta.subtitle = val.replace(/^["']|["']$/g, '');
    else if (key === 'sourcePrd') meta.sourcePrd = val.replace(/^["']|["']$/g, '');
    else if (key === 'role') {
      const cleanRole = val.replace(/^["']|["']$/g, '') as HelpRole;
      if (VALID_ROLES.has(cleanRole)) meta.role = cleanRole;
    } else if (key === 'sourceSections') {
      const bracketMatch = val.match(/^\[(.*)\]$/);
      if (bracketMatch) {
        meta.sourceSections = bracketMatch[1]
          .split(',')
          .map((item) => item.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      }
    }
  }

  return { frontmatter: meta, body };
}

/**
 * Filter conditional fenced blocks (`:::master-admin` / `:::regular-admin`)
 * before section and block parsing.
 */
function filterConditionalBlocks(body: string, isPermanentPrimary: boolean): string {
  const lines = body.split(/\r?\n/);
  const kept: string[] = [];
  let activeFence: 'master-admin' | 'regular-admin' | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === ':::master-admin') {
      activeFence = 'master-admin';
      continue;
    }
    if (trimmed === ':::regular-admin') {
      activeFence = 'regular-admin';
      continue;
    }
    if (trimmed === ':::' && activeFence !== null) {
      activeFence = null;
      continue;
    }

    if (activeFence === 'master-admin' && !isPermanentPrimary) continue;
    if (activeFence === 'regular-admin' && isPermanentPrimary) continue;
    kept.push(line);
  }

  return kept.join('\n');
}

/**
 * Parse inline markdown spans (`**bold**`, `` `code` ``, `[text](url)`).
 * Unknown tags or raw HTML remain plain escaped text.
 */
export function parseInlineSpans(text: string): HelpInlineSpan[] {
  const spans: HelpInlineSpan[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIdx = 0;

  for (const match of text.matchAll(tokenRegex)) {
    const matchIdx = match.index ?? 0;
    if (matchIdx > lastIdx) {
      spans.push({ type: 'text', text: text.slice(lastIdx, matchIdx) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      spans.push({ type: 'bold', text: token.slice(2, -2) });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      spans.push({ type: 'code', text: token.slice(1, -1) });
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const href = linkMatch[2].trim();
        const isSafeHref =
          href.startsWith('/') || href.startsWith('https://') || href.startsWith('http://');
        spans.push(
          isSafeHref
            ? { type: 'link', text: linkMatch[1], href }
            : { type: 'text', text: linkMatch[1] }
        );
      } else {
        spans.push({ type: 'text', text: token });
      }
    }
    lastIdx = matchIdx + token.length;
  }

  if (lastIdx < text.length) {
    spans.push({ type: 'text', text: text.slice(lastIdx) });
  }

  return spans.length > 0 ? spans : [{ type: 'text', text }];
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  return /^\|?[\s:|-]+\|?$/.test(trimmed) && trimmed.includes('-');
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function parseBlocks(lines: string[], isFaqSection: boolean): HelpBlock[] {
  const blocks: HelpBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code or mermaid flowchart
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing ```

      const codeContent = codeLines.join('\n');
      if (lang === 'mermaid') {
        blocks.push({
          type: 'flowchart',
          graph: parseFlowchartBlock(codeContent),
        });
      } else {
        blocks.push({
          type: 'code',
          language: lang,
          content: codeContent,
        });
      }
      continue;
    }

    // Image block ![alt](src)
    const imageMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imageMatch) {
      const src = imageMatch[2].trim();
      if (src.startsWith('/') || src.startsWith('https://') || src.startsWith('http://')) {
        blocks.push({ type: 'image', alt: imageMatch[1], src });
      }
      i += 1;
      continue;
    }

    // Heading level 3 / 4 (or FAQ question inside FAQ section)
    const h3Match = trimmed.match(/^###\s+(.+)$/);
    if (h3Match) {
      const headingText = h3Match[1].trim();
      if (isFaqSection || /^Q[:：]/i.test(headingText)) {
        const faqLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('### ') && !lines[i].trim().startsWith('## ')) {
          faqLines.push(lines[i]);
          i += 1;
        }
        blocks.push({
          type: 'faq',
          question: headingText.replace(/^Q[:：]\s*/i, ''),
          blocks: parseBlocks(faqLines, false),
        });
      } else {
        blocks.push({ type: 'heading', level: 3, text: headingText });
        i += 1;
      }
      continue;
    }

    const h4Match = trimmed.match(/^####\s+(.+)$/);
    if (h4Match) {
      blocks.push({ type: 'heading', level: 4, text: h4Match[1].trim() });
      i += 1;
      continue;
    }

    // Blockquote / GitHub-style Callout
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      let tone: CalloutTone = 'tip';
      let title = '';
      const firstLine = quoteLines[0] ?? '';
      const calloutMatch = firstLine.match(/^\[!(IMPORTANT|WARNING|TIP|NOTE|CAUTION)\]\s*(.*)$/i);
      if (calloutMatch) {
        const rawTag = calloutMatch[1].toUpperCase();
        if (rawTag === 'IMPORTANT' || rawTag === 'CAUTION') tone = 'important';
        else if (rawTag === 'WARNING') tone = 'warning';
        else tone = 'tip';
        title = calloutMatch[2].trim();
        quoteLines.shift();
      }
      blocks.push({
        type: 'callout',
        tone,
        title,
        blocks: parseBlocks(quoteLines, false),
      });
      continue;
    }

    // Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed).map((cell) => parseInlineSpans(cell));
      i += 2; // skip header + separator
      const rows: HelpInlineSpan[][][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]).map((cell) => parseInlineSpans(cell)));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Unordered or Ordered list
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const items: HelpInlineSpan[][] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (!cur) break;
        const itemMatch = ordered ? cur.match(/^\d+\.\s+(.+)$/) : cur.match(/^[-*]\s+(.+)$/);
        if (!itemMatch) break;
        items.push(parseInlineSpans(itemMatch[1].trim()));
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph (collect contiguous non-structural lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        cur.startsWith('```') ||
        cur.startsWith('#') ||
        cur.startsWith('>') ||
        /^[-*]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({
        type: 'paragraph',
        spans: parseInlineSpans(paraLines.join(' ')),
      });
    } else {
      i += 1;
    }
  }

  return blocks;
}

/**
 * Parse a role-scoped help Markdown document into safe structured AST sections.
 */
export function parseHelpMarkdown(
  rawMarkdown: string,
  options: MarkdownParseOptions = {}
): ParsedHelpDocument {
  const { frontmatter, body } = parseFrontmatter(rawMarkdown);
  const filteredBody = filterConditionalBlocks(body, Boolean(options.isPermanentPrimary));
  const lines = filteredBody.split(/\r?\n/);

  const sections: HelpSection[] = [];
  let currentTitle = frontmatter.title || '使用说明';
  let currentLines: string[] = [];
  let hasSeenH2 = false;

  const flushSection = () => {
    const trimmedContent = currentLines.join('\n').trim();
    if (!trimmedContent) return;
    const isFaq = /常见问题|FAQ/i.test(currentTitle);
    sections.push({
      id: slugify(currentTitle, sections.length + 1),
      title: currentTitle,
      blocks: parseBlocks(currentLines, isFaq),
    });
  };

  for (const line of lines) {
    const h2Match = line.trim().match(/^##\s+(.+)$/);
    if (h2Match) {
      if (hasSeenH2 || currentLines.some((l) => l.trim().length > 0)) {
        flushSection();
      }
      currentTitle = h2Match[1].trim();
      currentLines = [];
      hasSeenH2 = true;
    } else {
      currentLines.push(line);
    }
  }
  flushSection();

  return {
    frontmatter,
    sections,
  };
}
