/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SRC_ROOT = path.resolve(__dirname, '../src');
const FRONTEND_ROOT = path.resolve(__dirname, '..');

const ALLOWED_CSS_EXACT = new Set([
  './style.css',
  'vue-cropper/dist/index.css',
]);
const ALLOWED_CSS_PATTERN = /^tdesign-[a-z0-9-]+\/.+\.css$/;

const JARGON_PATTERNS = [
  { name: 'module-code', regex: /\bM[0-5][A-E]?\b/ },
  { name: 'PostgreSQL', regex: /PostgreSQL/i },
  { name: 'Monorepo', regex: /Monorepo/i },
  { name: 'task-relay', regex: /task-relay/i },
  { name: 'SSE', regex: /\bSSE\b/ },
  { name: '原型', regex: /原型/ },
];

const UI_ATTR_REGEX = /\b(?:placeholder|title|label|subtitle|alt|aria-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * Recursively collect all `.vue` and `.ts` files under `dir`.
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
async function collectSourceFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(fullPath)));
    } else if (entry.isFile() && (entry.name.endsWith('.vue') || entry.name.endsWith('.ts'))) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

/**
 * Convert a character offset into a 1-based line number.
 * @param {string} content
 * @param {number} index
 * @returns {number}
 */
function lineNumberAt(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

/**
 * Replace HTML comments (`<!-- ... -->`) with spaces while preserving line breaks.
 * @param {string} text
 * @returns {string}
 */
function stripHtmlCommentsPreserveLines(text) {
  return text.replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, ' '));
}

/**
 * Replace `<script ...>...</script>` blocks with spaces while preserving line breaks.
 * @param {string} text
 * @returns {string}
 */
function stripScriptBlocksPreserveLines(text) {
  return text.replace(/<script\b[\s\S]*?<\/script>/gi, (match) => match.replace(/[^\n]/g, ' '));
}

/**
 * Extract the `<template>` region of a `.vue` file, preserving original line offsets.
 * @param {string} content
 * @returns {{ text: string, startLine: number } | null}
 */
function extractTemplateSection(content) {
  const openIdx = content.search(/<template(?:\s|>)/i);
  const closeIdx = content.lastIndexOf('</template>');
  if (openIdx === -1 || closeIdx === -1 || closeIdx <= openIdx) {
    return null;
  }
  const tagEndIdx = content.indexOf('>', openIdx);
  if (tagEndIdx === -1 || tagEndIdx >= closeIdx) {
    return null;
  }
  const startLine = lineNumberAt(content, tagEndIdx + 1);
  return {
    text: content.slice(tagEndIdx + 1, closeIdx),
    startLine,
  };
}

/**
 * Extract `<script>` content from a `.vue` file.
 * @param {string} content
 * @returns {string}
 */
function extractScriptContent(content) {
  const matches = [...content.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  return matches.map((m) => m[1]).join('\n');
}

/**
 * Check whether a CSS import specifier is explicitly allowed.
 * @param {string} specifier
 * @returns {boolean}
 */
function isAllowedCssImport(specifier) {
  const clean = specifier.split('?')[0];
  return ALLOWED_CSS_EXACT.has(clean) || ALLOWED_CSS_PATTERN.test(clean);
}

/**
 * Extract string literals from TypeScript source (skipping comments) with 1-based line numbers.
 * @param {string} content
 * @returns {Array<{ value: string, line: number }>}
 */
function extractTsStringLiterals(content) {
  const literals = [];
  let line = 1;
  let i = 0;

  while (i < content.length) {
    const ch = content[i];
    const next = content[i + 1];

    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < content.length && content[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < content.length && !(content[i] === '*' && content[i + 1] === '/')) {
        if (content[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }

    // Single, double, or backtick string literal
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      const startLine = line;
      let buf = '';
      i += 1;
      while (i < content.length) {
        const cur = content[i];
        if (cur === '\\') {
          if (i + 1 < content.length) {
            if (content[i + 1] === '\n') line += 1;
            buf += cur + content[i + 1];
            i += 2;
            continue;
          }
        }
        if (cur === '\n') {
          line += 1;
        }
        if (cur === quote) {
          i += 1;
          break;
        }
        buf += cur;
        i += 1;
      }
      literals.push({ value: buf, line: startLine });
      continue;
    }

    i += 1;
  }

  return literals;
}

/**
 * Format relative path from `dream-frontend/`.
 * @param {string} absPath
 * @returns {string}
 */
function relPath(absPath) {
  return path.relative(FRONTEND_ROOT, absPath).split(path.sep).join('/');
}

/**
 * Determine whether a `v-html` usage is an explicitly whitelisted SVG captcha.
 * @param {string[]} templateLines
 * @param {number} lineIdx
 * @param {string} scriptContent
 * @returns {boolean}
 */
function isAllowedVHtml(templateLines, lineIdx, scriptContent) {
  const currentLine = templateLines[lineIdx] || '';
  const prevLine = lineIdx > 0 ? templateLines[lineIdx - 1] : '';
  if (
    currentLine.includes('dream-ui-allow: svg-captcha') ||
    prevLine.includes('dream-ui-allow: svg-captcha')
  ) {
    return true;
  }

  const hasExactCaptchaAttr = /v-html\s*=\s*["'](?:captchaImage|captchaSvg)["']/.test(currentLine);
  if (!hasExactCaptchaAttr) {
    return false;
  }

  const windowStart = Math.max(0, lineIdx - 3);
  const windowEnd = Math.min(templateLines.length - 1, lineIdx + 3);
  const nearbyText = templateLines.slice(windowStart, windowEnd + 1).join('\n');
  const hasSvgGuardInTemplate = /v-if\s*=\s*["'][^"']*isSvgCaptcha[^"']*["']/.test(nearbyText);
  const hasSvgGuardInScript =
    /\bisSvgCaptcha\b/.test(scriptContent) && /startsWith\(\s*['"]<svg['"]\s*\)/.test(scriptContent);

  return hasSvgGuardInTemplate && hasSvgGuardInScript;
}

async function runAudit() {
  const files = await collectSourceFiles(SRC_ROOT);

  /** @type {Record<string, Array<{ file: string, line: number, detail: string }>>} */
  const violations = {
    'check-1-no-custom-css': [],
    'check-2-no-slate-400': [],
    'check-3-no-teal': [],
    'check-4-no-native-select': [],
    'check-5-no-v-html': [],
    'check-6-no-dev-jargon': [],
    'check-7-no-raw-overlay-in-views': [],
  };

  for (const absPath of files) {
    const content = await fs.readFile(absPath, 'utf8');
    const fileRel = relPath(absPath);
    const isVue = absPath.endsWith('.vue');
    const lines = content.split('\n');

    // Check 1: Zero Custom CSS / <style>
    if (isVue) {
      const noCommentsOrScripts = stripHtmlCommentsPreserveLines(
        stripScriptBlocksPreserveLines(content)
      );
      for (const match of noCommentsOrScripts.matchAll(/<style(?:\s|>|$)/gi)) {
        const idx = match.index ?? 0;
        violations['check-1-no-custom-css'].push({
          file: fileRel,
          line: lineNumberAt(noCommentsOrScripts, idx),
          detail: 'Forbidden <style> block found in .vue SFC',
        });
      }
    }

    const scriptArea = isVue ? extractScriptContent(content) : content;
    const cssImportRegex =
      /(?:^|\n)\s*import\s+(?:[^'"\n;]+\s+from\s+)?['"]([^'"]+\.css(?:\?[^'"]*)?)['"]/g;
    for (const match of scriptArea.matchAll(cssImportRegex)) {
      const spec = match[1];
      if (!isAllowedCssImport(spec)) {
        const line = isVue
          ? lineNumberAt(content, content.indexOf(match[0].trim()))
          : lineNumberAt(content, match.index ?? 0);
        violations['check-1-no-custom-css'].push({
          file: fileRel,
          line,
          detail: `Forbidden CSS import "${spec}"`,
        });
      }
    }

    // Check 2: No text-slate-400
    lines.forEach((lineText, idx) => {
      if (/\btext-slate-400\b/.test(lineText)) {
        violations['check-2-no-slate-400'].push({
          file: fileRel,
          line: idx + 1,
          detail: 'Forbidden contrast-failing token "text-slate-400"',
        });
      }
    });

    // Check 3: No teal-* outside dream-ui-allow: group-class-teal
    if (!content.includes('dream-ui-allow: group-class-teal')) {
      const forbiddenTealRegex =
        /(?<![a-zA-Z0-9_-])(?:bg|text|border|ring|divide|outline|fill|stroke|from|via|to)(?:-[trblxyse]+)?-teal-[a-z0-9-]*/g;
      lines.forEach((lineText, idx) => {
        for (const tealMatch of lineText.matchAll(forbiddenTealRegex)) {
          violations['check-3-no-teal'].push({
            file: fileRel,
            line: idx + 1,
            detail: `Forbidden teal token "${tealMatch[0]}" without "dream-ui-allow: group-class-teal"`,
          });
        }
      });
    }

    // Template-only checks (Check 4, Check 5, Check 6 template copy)
    if (isVue) {
      const templateSection = extractTemplateSection(content);
      if (templateSection) {
        const cleanedTemplate = stripHtmlCommentsPreserveLines(templateSection.text);
        const tplLines = cleanedTemplate.split('\n');
        const scriptContent = extractScriptContent(content);

        // Check 4: No native <select>
        for (const match of cleanedTemplate.matchAll(/<select(?=[\s>])/gi)) {
          const offsetLine = lineNumberAt(cleanedTemplate, match.index ?? 0) - 1;
          violations['check-4-no-native-select'].push({
            file: fileRel,
            line: templateSection.startLine + offsetLine,
            detail: 'Forbidden native <select> element; use DreamDrawerSelect instead',
          });
        }

        // Check 5: Zero v-html outside explicit SVG captcha whitelist
        tplLines.forEach((lineText, idx) => {
          if (/\bv-html(?:\s*=|[\s/>])/.test(lineText)) {
            if (!isAllowedVHtml(tplLines, idx, scriptContent)) {
              violations['check-5-no-v-html'].push({
                file: fileRel,
                line: templateSection.startLine + idx,
                detail: 'Forbidden v-html directive outside explicit svg-captcha whitelist',
              });
            }
          }
        });

        // Check 7: No raw `fixed inset-0` overlays in src/views/** (excluding src/components/ui/**)
        if (fileRel.startsWith('src/views/') && !fileRel.startsWith('src/components/ui/')) {
          for (const match of cleanedTemplate.matchAll(/\bfixed\s+inset-0\b/g)) {
            const offsetLine = lineNumberAt(cleanedTemplate, match.index ?? 0) - 1;
            violations['check-7-no-raw-overlay-in-views'].push({
              file: fileRel,
              line: templateSection.startLine + offsetLine,
              detail:
                'Forbidden raw "fixed inset-0" overlay in view; use DreamBottomSheet, DreamModal, or DreamDrawerSelect instead',
            });
          }
        }

        // Check 6 (part A): Scan visible template text nodes and UI copy attributes
        const withoutSvg = cleanedTemplate.replace(/<svg\b[\s\S]*?<\/svg>/gi, (m) =>
          m.replace(/[^\n]/g, ' ')
        );
        // Check UI string attributes (placeholder, title, label, subtitle, alt, aria-label)
        for (const attrMatch of withoutSvg.matchAll(UI_ATTR_REGEX)) {
          const attrVal = attrMatch[1] ?? attrMatch[2] ?? '';
          const attrLine =
            templateSection.startLine + lineNumberAt(withoutSvg, attrMatch.index ?? 0) - 1;
          for (const rule of JARGON_PATTERNS) {
            const hit = attrVal.match(rule.regex);
            if (hit) {
              violations['check-6-no-dev-jargon'].push({
                file: fileRel,
                line: attrLine,
                detail: `Forbidden dev jargon "${hit[0]}" in template attribute`,
              });
            }
          }
        }
        // Check text outside HTML tags
        const textOnly = withoutSvg.replace(/<[^>]+>/g, (m) => m.replace(/[^\n]/g, ' '));
        textOnly.split('\n').forEach((lineText, idx) => {
          for (const rule of JARGON_PATTERNS) {
            const hit = lineText.match(rule.regex);
            if (hit) {
              violations['check-6-no-dev-jargon'].push({
                file: fileRel,
                line: templateSection.startLine + idx,
                detail: `Forbidden dev jargon "${hit[0]}" in template copy`,
              });
            }
          }
        });
      }
    }

    // Check 6 (part B): Scan src/i18n/index.ts string literals
    if (fileRel === 'src/i18n/index.ts') {
      const literals = extractTsStringLiterals(content);
      for (const literal of literals) {
        for (const rule of JARGON_PATTERNS) {
          const hit = literal.value.match(rule.regex);
          if (hit) {
            violations['check-6-no-dev-jargon'].push({
              file: fileRel,
              line: literal.line,
              detail: `Forbidden dev jargon "${hit[0]}" in i18n copy`,
            });
          }
        }
      }
    }
  }

  const ruleDescriptions = [
    ['check-1-no-custom-css', 'Check 1: Zero Custom CSS / <style>'],
    ['check-2-no-slate-400', 'Check 2: No text-slate-400'],
    ['check-3-no-teal', 'Check 3: No teal-* Outside Group-Class Calendar'],
    ['check-4-no-native-select', 'Check 4: No Native <select>'],
    ['check-5-no-v-html', 'Check 5: Zero v-html Outside SVG Captcha Whitelist'],
    ['check-6-no-dev-jargon', 'Check 6: Zero Dev Jargon in User Copy'],
    ['check-7-no-raw-overlay-in-views', 'Check 7: No Raw fixed inset-0 Overlays in Views'],
  ];

  console.log(`Dream UI Audit — scanned ${files.length} source files under src/`);
  let totalViolations = 0;

  for (const [key, label] of ruleDescriptions) {
    const hits = violations[key];
    totalViolations += hits.length;
    if (hits.length === 0) {
      console.log(`[PASS] ${label}`);
    } else {
      console.error(`[FAIL] ${label} (${hits.length} violation(s))`);
      for (const hit of hits) {
        console.error(`       ${hit.file}:${hit.line} — ${hit.detail}`);
      }
    }
  }

  if (totalViolations > 0) {
    console.error(`\nUI audit failed with ${totalViolations} violation(s).`);
    process.exit(1);
  }

  console.log(`\nAll ${ruleDescriptions.length} UI audit checks passed.`);
  process.exit(0);
}

runAudit().catch((error) => {
  console.error('[ui-audit] Unexpected error:', error);
  process.exit(1);
});
