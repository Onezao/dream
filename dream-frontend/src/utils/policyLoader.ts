/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { HelpSection } from '../types/help';
import { parseHelpMarkdown } from './helpMarkdownParser';

export type PolicyDocKey = 'terms' | 'privacy' | 'about';

export interface ResolvedPolicyDocument {
  key: PolicyDocKey;
  title: string;
  version: string;
  effectiveDate: string;
  sections: HelpSection[];
  resolvedLocale: string;
}

const policyMarkdownLoaders = import.meta.glob<string>('../content/policies/**/*.md', {
  query: '?raw',
  import: 'default',
});

const DEFAULT_LOCALE = 'zh-CN';
const parsedPolicyCache = new Map<string, ResolvedPolicyDocument>();

const POLICY_KEY_ALIASES: Record<string, PolicyDocKey> = {
  terms: 'terms',
  user_agreement: 'terms',
  privacy: 'privacy',
  privacy_policy: 'privacy',
  about: 'about',
};

export function normalizePolicyKey(rawKey: string | undefined | null): PolicyDocKey | null {
  if (!rawKey) return null;
  return POLICY_KEY_ALIASES[rawKey.trim().toLowerCase()] ?? null;
}

function buildPolicyPath(locale: string, key: PolicyDocKey): string {
  return `../content/policies/${locale}/${key}.md`;
}

function extractPolicyMeta(raw: string): { version: string; effectiveDate: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let version = '1.0.0';
  let effectiveDate = '2026-01-01';
  if (!match) return { version, effectiveDate };

  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (key === 'version' && val) version = val;
    else if (key === 'effectiveDate' && val) effectiveDate = val;
  }

  return { version, effectiveDate };
}

export async function loadPolicyDocument(
  rawKey: string | undefined | null,
  locale: string
): Promise<ResolvedPolicyDocument | null> {
  const key = normalizePolicyKey(rawKey);
  if (!key) return null;

  const cacheKey = `${locale}:${key}`;
  const cached = parsedPolicyCache.get(cacheKey);
  if (cached) return cached;

  const preferredPath = buildPolicyPath(locale, key);
  const fallbackPath = buildPolicyPath(DEFAULT_LOCALE, key);

  let loader = policyMarkdownLoaders[preferredPath];
  let resolvedLocale = locale;
  if (!loader && locale !== DEFAULT_LOCALE) {
    loader = policyMarkdownLoaders[fallbackPath];
    resolvedLocale = DEFAULT_LOCALE;
  }

  if (!loader) return null;

  const rawMarkdown = await loader();
  const meta = extractPolicyMeta(rawMarkdown);
  const parsed = parseHelpMarkdown(rawMarkdown);

  const result: ResolvedPolicyDocument = {
    key,
    title: parsed.frontmatter.title,
    version: meta.version,
    effectiveDate: meta.effectiveDate,
    sections: parsed.sections,
    resolvedLocale,
  };
  parsedPolicyCache.set(cacheKey, result);
  return result;
}
