#!/usr/bin/env node
/**
 * (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
 *
 * Validates docs/CONTEXT_MAP.md:
 * - every referenced Markdown document exists;
 * - every `§N[.M]` section reference maps to a real numbered heading.
 *
 * Usage:
 *   node scripts/check-context-map.mjs [--map <path>] [--quiet]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MAP = path.join(ROOT, 'docs/CONTEXT_MAP.md');

function parseArgs(argv) {
  let mapPath = DEFAULT_MAP;
  let quiet = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--quiet') {
      quiet = true;
    } else if (argv[i] === '--map' && argv[i + 1]) {
      mapPath = path.resolve(ROOT, argv[i + 1]);
      i += 1;
    }
  }
  return { mapPath, quiet };
}

function extractSectionNumbers(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const sections = new Set();
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^#{1,6}\s+(\d+(?:\.\d+)*[a-z]?)(?:[.、\s]|$)/);
    if (match) {
      sections.add(match[1]);
    }
  }
  return sections;
}

function resolveDocPath(token) {
  const normalized = token.replace(/^\.\//, '');
  if (normalized.includes('/')) {
    return path.join(ROOT, normalized);
  }
  const candidates = [
    path.join(ROOT, normalized),
    path.join(ROOT, 'docs', normalized),
    path.join(ROOT, 'docs/prd', normalized),
    path.join(ROOT, 'docs/tdd', normalized),
    path.join(ROOT, 'docs/guides', normalized),
  ].filter((candidate) => fs.existsSync(candidate));
  return candidates.length === 1 ? candidates[0] : null;
}

function isTableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return false;
  if (trimmed.includes('任务类型')) return false;
  return !/^\|[\s:|-]+\|$/.test(trimmed);
}

function main() {
  const { mapPath, quiet } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(mapPath)) {
    console.error(`❌ CONTEXT_MAP not found: ${path.relative(ROOT, mapPath)}`);
    process.exit(1);
  }

  const lines = fs.readFileSync(mapPath, 'utf8').split(/\r?\n/);
  const headingCache = new Map();
  const errors = [];
  const checkedSections = new Set();
  const checkedDocs = new Set();

  for (const line of lines.filter(isTableRow)) {
    const cells = line.split('|').slice(2, -1);
    const segments = cells.join('；').split(/[；;]/);

    for (const segment of segments) {
      const docTokens = [...segment.matchAll(/`([^`]+\.md)`/g)]
        .map((match) => match[1])
        .filter((token) => !token.includes('*'));
      if (docTokens.length === 0) {
        continue;
      }

      const sectionTokens = [...segment.matchAll(/§\s*(\d+(?:\.\d+)*[a-z]?)/g)].map(
        (match) => match[1]
      );

      for (const token of docTokens) {
        const docPath = resolveDocPath(token);
        if (!docPath || !fs.existsSync(docPath)) {
          errors.push(`文档不存在或无法解析：${token}`);
          continue;
        }

        const relative = path.relative(ROOT, docPath);
        checkedDocs.add(relative);

        if (sectionTokens.length === 0) {
          continue;
        }

        if (!headingCache.has(docPath)) {
          headingCache.set(docPath, extractSectionNumbers(docPath));
        }
        const headings = headingCache.get(docPath);

        for (const section of sectionTokens) {
          const key = `${relative}#§${section}`;
          if (checkedSections.has(key)) {
            continue;
          }
          checkedSections.add(key);
          if (!headings.has(section)) {
            errors.push(`${relative} 缺少 §${section}（当前章节：${[...headings].join(', ')}）`);
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    console.error('❌ CONTEXT_MAP 校验失败：');
    for (const error of errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  if (!quiet) {
    console.log(
      `✅ CONTEXT_MAP 校验通过：${checkedDocs.size} 个文档，${checkedSections.size} 个章节引用。`
    );
  }
}

main();
