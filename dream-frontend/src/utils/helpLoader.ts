/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { HelpRole, ResolvedHelpResult } from '../types/help';
import { parseHelpMarkdown, type MarkdownParseOptions } from './helpMarkdownParser';

const helpMarkdownLoaders = import.meta.glob<string>('../content/help/**/*.md', {
  query: '?raw',
  import: 'default',
});

const SEEN_STORAGE_PREFIX = 'dream_help_seen_';
const DEFAULT_LOCALE = 'zh-CN';
const parsedHelpCache = new Map<string, ResolvedHelpResult>();

function buildHelpPath(locale: string, helpKey: string, role: HelpRole): string {
  return `../content/help/${locale}/${helpKey}/${role}.md`;
}

export function hasHelpDocument(helpKey: string | null | undefined, role: HelpRole): boolean {
  if (!helpKey) return false;
  return (
    Boolean(helpMarkdownLoaders[buildHelpPath(DEFAULT_LOCALE, helpKey, role)]) ||
    Boolean(helpMarkdownLoaders[buildHelpPath('en-US', helpKey, role)])
  );
}

export async function loadHelpDocument(
  helpKey: string,
  role: HelpRole,
  locale: string,
  options: MarkdownParseOptions = {}
): Promise<ResolvedHelpResult | null> {
  const cacheKey = `${locale}:${helpKey}:${role}:${Boolean(options.isPermanentPrimary)}`;
  const cached = parsedHelpCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const preferredPath = buildHelpPath(locale, helpKey, role);
  const fallbackPath = buildHelpPath(DEFAULT_LOCALE, helpKey, role);

  let loader = helpMarkdownLoaders[preferredPath];
  let resolvedLocale = locale;
  let isFallbackLocale = false;

  if (!loader && locale !== DEFAULT_LOCALE) {
    loader = helpMarkdownLoaders[fallbackPath];
    resolvedLocale = DEFAULT_LOCALE;
    isFallbackLocale = true;
  }

  if (!loader) {
    return null;
  }

  const rawMarkdown = await loader();
  const document = parseHelpMarkdown(rawMarkdown, options);

  const result: ResolvedHelpResult = {
    helpKey,
    role,
    requestedLocale: locale,
    resolvedLocale,
    isFallbackLocale,
    document,
  };
  parsedHelpCache.set(cacheKey, result);
  return result;
}

export function isHelpUnread(helpKey: string | null | undefined, role: HelpRole): boolean {
  if (!helpKey || !hasHelpDocument(helpKey, role)) return false;
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(`${SEEN_STORAGE_PREFIX}${helpKey}_${role}`) !== '1';
  } catch {
    return false;
  }
}

export function markHelpRead(helpKey: string | null | undefined, role: HelpRole): void {
  if (!helpKey) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`${SEEN_STORAGE_PREFIX}${helpKey}_${role}`, '1');
  } catch {
    // Ignore restricted storage environments.
  }
}
