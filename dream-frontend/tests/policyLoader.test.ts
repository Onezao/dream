/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import * as helpMarkdownParser from '../src/utils/helpMarkdownParser';

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const POLICY_LOADER_PATH = path.join(FRONTEND_ROOT, 'src/utils/policyLoader.ts');
const REGISTER_VIEW_PATH = path.join(FRONTEND_ROOT, 'src/views/RegisterView.vue');
const POLICIES_ROOT = path.join(FRONTEND_ROOT, 'src/content/policies');

interface PolicyLoaderModule {
  normalizePolicyKey: (rawKey: string | undefined | null) => 'terms' | 'privacy' | 'about' | null;
  loadPolicyDocument: (
    rawKey: string | undefined | null,
    locale: string
  ) => Promise<{
    key: 'terms' | 'privacy' | 'about';
    title: string;
    version: string;
    effectiveDate: string;
    sections: unknown[];
    resolvedLocale: string;
  } | null>;
}

function loadPolicyLoaderModule(): PolicyLoaderModule {
  const source = fs.readFileSync(POLICY_LOADER_PATH, 'utf8');

  const loaders: Record<string, () => Promise<string>> = {};
  for (const locale of fs.readdirSync(POLICIES_ROOT)) {
    const localeDir = path.join(POLICIES_ROOT, locale);
    if (!fs.statSync(localeDir).isDirectory()) continue;
    for (const file of fs.readdirSync(localeDir)) {
      if (!file.endsWith('.md')) continue;
      const fullPath = path.join(localeDir, file);
      const globKey = `../content/policies/${locale}/${file}`;
      loaders[globKey] = async () => fs.readFileSync(fullPath, 'utf8');
    }
  }

  const transformedSource = source.replace(
    /import\.meta\.glob<string>\([\s\S]*?\);/,
    '__POLICY_MARKDOWN_LOADERS__;'
  );

  const transpiled = ts.transpileModule(transformedSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const moduleExports: Record<string, unknown> = {};
  const moduleObject = { exports: moduleExports };
  const customRequire = (specifier: string) => {
    if (specifier === './helpMarkdownParser') {
      return helpMarkdownParser;
    }
    throw new Error(`Unexpected require in policyLoader.ts: ${specifier}`);
  };

  const factory = new Function(
    'require',
    'module',
    'exports',
    '__POLICY_MARKDOWN_LOADERS__',
    transpiled
  );
  factory(customRequire, moduleObject, moduleExports, loaders);

  return moduleObject.exports as unknown as PolicyLoaderModule;
}

describe('policyLoader and RegisterView policy loading', () => {
  const policyLoader = loadPolicyLoaderModule();

  it('normalizes legacy policy keys to local markdown doc keys', () => {
    expect(policyLoader.normalizePolicyKey('privacy_policy')).toBe('privacy');
    expect(policyLoader.normalizePolicyKey('user_agreement')).toBe('terms');
    expect(policyLoader.normalizePolicyKey('privacy')).toBe('privacy');
    expect(policyLoader.normalizePolicyKey('terms')).toBe('terms');
    expect(policyLoader.normalizePolicyKey('about')).toBe('about');
    expect(policyLoader.normalizePolicyKey('unknown_key')).toBeNull();
  });

  it('resolves privacy_policy and user_agreement in zh-CN and en-US', async () => {
    const zhPrivacy = await policyLoader.loadPolicyDocument('privacy_policy', 'zh-CN');
    expect(zhPrivacy).not.toBeNull();
    expect(zhPrivacy?.key).toBe('privacy');
    expect(zhPrivacy?.resolvedLocale).toBe('zh-CN');
    expect(zhPrivacy?.title.length).toBeGreaterThan(0);
    expect(parseInt(zhPrivacy?.version ?? '', 10)).toBeGreaterThanOrEqual(1);
    expect(zhPrivacy?.effectiveDate.length).toBeGreaterThan(0);
    expect(zhPrivacy?.sections.length).toBeGreaterThan(0);

    const zhTerms = await policyLoader.loadPolicyDocument('user_agreement', 'zh-CN');
    expect(zhTerms).not.toBeNull();
    expect(zhTerms?.key).toBe('terms');
    expect(zhTerms?.resolvedLocale).toBe('zh-CN');
    expect(zhTerms?.title.length).toBeGreaterThan(0);
    expect(parseInt(zhTerms?.version ?? '', 10)).toBeGreaterThanOrEqual(1);
    expect(zhTerms?.effectiveDate.length).toBeGreaterThan(0);
    expect(zhTerms?.sections.length).toBeGreaterThan(0);

    const enPrivacy = await policyLoader.loadPolicyDocument('privacy_policy', 'en-US');
    expect(enPrivacy).not.toBeNull();
    expect(enPrivacy?.key).toBe('privacy');
    expect(enPrivacy?.resolvedLocale).toBe('en-US');
    expect(enPrivacy?.title.length).toBeGreaterThan(0);

    const enTerms = await policyLoader.loadPolicyDocument('user_agreement', 'en-US');
    expect(enTerms).not.toBeNull();
    expect(enTerms?.key).toBe('terms');
    expect(enTerms?.resolvedLocale).toBe('en-US');
    expect(enTerms?.title.length).toBeGreaterThan(0);
  });

  it('falls back to zh-CN when an unsupported locale is requested', async () => {
    const doc = await policyLoader.loadPolicyDocument('privacy_policy', 'fr-FR');
    expect(doc).not.toBeNull();
    expect(doc?.resolvedLocale).toBe('zh-CN');
  });

  it('returns null for unknown policy keys', async () => {
    const doc = await policyLoader.loadPolicyDocument('nonexistent_policy', 'zh-CN');
    expect(doc).toBeNull();
  });

  it('ensures RegisterView.vue loads policies from policyLoader instead of /api/auth/v1/policies', () => {
    const source = fs.readFileSync(REGISTER_VIEW_PATH, 'utf8');

    expect(source).not.toContain('getPolicy');
    expect(source).toContain("import { loadPolicyDocument } from '../utils/policyLoader';");
    expect(source).toContain('await loadPolicyDocument(key, locale.value)');
    expect(source).toContain('parseInt(doc.version, 10)');
    expect(source).toContain('Number.isFinite(parsedVersion) && parsedVersion > 0 ? parsedVersion : 1');
    expect(source).toContain("content: ''");
    expect(source).toContain('effectiveDate: doc.effectiveDate');
  });
});
