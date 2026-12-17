/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { parseHelpMarkdown } from '../src/utils/helpMarkdownParser';

const HELP_CONTENT_ROOT = path.resolve(__dirname, '../src/content/help');
const REPO_ROOT = path.resolve(__dirname, '../..');

const FORBIDDEN_USER_JARGON: Array<{ name: string; regex: RegExp }> = [
  { name: 'module-code', regex: /\bM[0-5][A-E]?\b/ },
  { name: 'standalone-TS', regex: /\bTS\b/ },
  { name: 'state-enum', regex: /\b(?:PENDING_PAYMENT|SUBBED_IN|AUTO_RENEWAL)\b/ },
  { name: 'stateDiagram-v2', regex: /stateDiagram-v2/ },
  { name: 'dream-worker', regex: /dream-worker/i },
  { name: 'PRD-term', regex: /\bPRD\b/ },
];

function collectMarkdownFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectMarkdownFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

describe('help markdown content audit', () => {
  const mdFiles = collectMarkdownFiles(HELP_CONTENT_ROOT);

  it('has at least one help markdown file', () => {
    expect(mdFiles.length).toBeGreaterThan(0);
  });

  it.each(mdFiles)('validates frontmatter, sourcePrd, flowcharts, and jargon for %s', (filePath) => {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = parseHelpMarkdown(raw, { isPermanentPrimary: true });

    expect(parsed.frontmatter.title.length).toBeGreaterThan(0);
    expect(parsed.frontmatter.sourcePrd.length).toBeGreaterThan(0);

    const prdPath = path.resolve(REPO_ROOT, parsed.frontmatter.sourcePrd);
    expect(fs.existsSync(prdPath)).toBe(true);
    expect(parsed.sections.length).toBeGreaterThan(0);

    for (const section of parsed.sections) {
      for (const block of section.blocks) {
        if (block.type === 'flowchart') {
          expect(block.graph.parseError).toBeUndefined();
          expect(block.graph.nodeOrder.length).toBeGreaterThan(0);
          for (const edge of block.graph.edges) {
            expect(edge.label).not.toMatch(/[\[\]]/);
          }
        }
      }
    }

    // Strip frontmatter before scanning user-facing copy
    const bodyOnly = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    for (const rule of FORBIDDEN_USER_JARGON) {
      expect(bodyOnly).not.toMatch(rule.regex);
    }
  });
});
