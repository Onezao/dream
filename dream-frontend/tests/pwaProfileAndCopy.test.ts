/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale, type SupportedLocale } from '../src/i18n';
import type { AppUpdateResult } from '../src/utils/pwaLifecycle';
import { resolveUpdateNotice, shouldShowTestEnvBanner } from '../src/utils/pwaUiLogic';

const ROOT = path.resolve(__dirname, '..');
const FORBIDDEN_TERMS = /PWA|Service Worker|缓存|M0|SSE/i;

function read(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function flattenFeatureCopy(locale: SupportedLocale): Record<string, string> {
  const messages = i18n.global.getLocaleMessage(locale) as Record<string, Record<string, unknown>>;
  const result: Record<string, string> = {};

  for (const namespace of ['pwaInstall', 'pwaUpdate']) {
    const walk = (value: unknown, prefix: string): void => {
      if (typeof value === 'string') {
        result[`${prefix}`] = value;
        return;
      }
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
          walk(child, `${prefix}.${key}`);
        }
      }
    };
    walk(messages[namespace], namespace);
  }
  return result;
}

describe('PWA profile settings and bilingual copy', () => {
  it.each<SupportedLocale>(['zh-CN', 'en-US'])(
    'ships paired, jargon-free pwaInstall/pwaUpdate copy in %s',
    (locale) => {
      setLocale(locale);
      const copy = flattenFeatureCopy(locale);
      expect(Object.keys(copy).length).toBeGreaterThan(20);

      for (const [key, value] of Object.entries(copy)) {
        expect(value.trim().length).toBeGreaterThan(0);
        expect(value).not.toMatch(FORBIDDEN_TERMS);
        expect(key).not.toContain('v1.0.0');
      }
    }
  );

  it('uses the same feature key set in both languages', () => {
    expect(Object.keys(flattenFeatureCopy('zh-CN')).sort()).toEqual(
      Object.keys(flattenFeatureCopy('en-US')).sort()
    );
  });

  it('keeps the exact required zh-CN and en-US user-facing strings', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('pwaInstall.hintTitle')).toBe('把 DreamVip 放到桌面，打开更方便');
    expect(i18n.global.t('pwaInstall.hintView')).toBe('查看方法');
    expect(i18n.global.t('pwaInstall.hintDismiss')).toBe('暂不');
    expect(i18n.global.t('pwaInstall.stepsWechatBrowser')).toBe('右上角 → 在浏览器中打开');
    expect(i18n.global.t('pwaInstall.stepsIosShare')).toContain('分享');
    expect(i18n.global.t('pwaInstall.stepsIosAdd')).toContain('添加到主屏幕');
    expect(i18n.global.t('pwaInstall.stepsDesktop')).toContain('浏览器菜单 → 安装应用');
    expect(i18n.global.t('pwaUpdate.entryInstall')).toBe('安装到桌面');
    expect(i18n.global.t('pwaUpdate.entryCheck')).toBe('检查更新');
    expect(i18n.global.t('pwaUpdate.entryClear')).toBe('清理离线数据');
    expect(i18n.global.t('pwaUpdate.updateAvailable')).toBe('正在更新');
    expect(i18n.global.t('pwaUpdate.updateCurrent')).toBe('已是最新版本');
    expect(i18n.global.t('pwaUpdate.updateUnavailable')).toBe('暂时无法检查，请稍后重试');
    expect(i18n.global.t('pwaUpdate.testEnvBanner')).toBe('测试环境 · 数据仅用于验证');

    setLocale('en-US');
    expect(i18n.global.t('pwaInstall.hintView')).toBe('How to');
    expect(i18n.global.t('pwaUpdate.entryInstall')).toBe('Add to desktop');
    expect(i18n.global.t('pwaUpdate.updateAvailable')).toBe('Updating');
    expect(i18n.global.t('pwaUpdate.testEnvBanner')).toBe(
      'Test environment · Data is for verification only'
    );
  });

  it('renders three independent preference rows and uses the injected version', () => {
    const profile = read('src/views/ProfileView.vue');

    expect(profile).toContain('data-testid="pwa-install-entry"');
    expect(profile).toContain('data-testid="pwa-update-check-entry"');
    expect(profile).toContain('data-testid="pwa-clear-offline-entry"');
    expect(profile).toContain('@click="installGuideVisible = true"');
    expect(profile).toContain('@click="handleCheckUpdate"');
    expect(profile).toContain('@click="handleClearCache"');
    expect(profile).toContain("requestManualAppUpdateCheck()");
    expect(profile).toContain('resolveUpdateNotice(result)');
    expect(profile).toContain("t('pwaUpdate.entryCheckDesc', { version: APP_VERSION })");
    expect(profile).toContain("from '../utils/appVersion'");
    expect(profile).toContain('clearL3Snapshots()');
    expect(profile).toContain("t('pwaUpdate.offlineDataCleared')");
    expect(profile).toContain('<PwaInstallGuide');
    expect(profile).toContain('v-model:visible="installGuideVisible"');
    expect(profile).not.toContain('v1.0.0');
    expect(profile).not.toContain('testEnvBanner');
  });

  it('removes hard-coded example versions from the language packs', () => {
    const i18nSource = read('src/i18n/index.ts');
    expect(i18nSource).not.toContain('v1.0.0');
    expect(i18nSource).not.toContain('checkUpdateClearCache');
  });

  it('renders one non-modal test banner from App.vue in the test environment only', () => {
    const app = read('src/App.vue');
    const profile = read('src/views/ProfileView.vue');

    expect(app).toContain('shouldShowTestEnvBanner');
    expect(app).toContain("typeof APP_ENV !== 'undefined' ? APP_ENV : undefined");
    expect(app).toContain('v-if="isTestEnv"');
    expect(app).toContain("t('pwaUpdate.testEnvBanner')");
    expect(app).toContain('pointer-events-none');
    expect(app).not.toContain('fixed inset-0');
    expect(profile).not.toContain('isTestEnv');
  });

  it('consumes the one-shot forced-reload notice from the shared app shell', () => {
    const app = read('src/App.vue');
    const profile = read('src/views/ProfileView.vue');

    expect(app).toContain('globalThis.sessionStorage?.getItem(UPDATE_NOTICE_KEY)');
    expect(app).toContain('globalThis.sessionStorage.removeItem(UPDATE_NOTICE_KEY)');
    expect(app).toContain("t('pwaUpdate.reloadNotice')");
    expect(profile).not.toContain('UPDATE_NOTICE_KEY');
    expect(profile).not.toContain('pwaUpdate.reloadNotice');
  });
});

describe('Manual update check behavior (pure four-state mapping)', () => {
  const cases: Array<{
    result: AppUpdateResult;
    copyKey: string;
    theme: 'success' | 'error';
    zh: string;
    en: string;
  }> = [
    {
      result: 'available',
      copyKey: 'pwaUpdate.updateAvailable',
      theme: 'success',
      zh: '正在更新',
      en: 'Updating',
    },
    {
      result: 'current',
      copyKey: 'pwaUpdate.updateCurrent',
      theme: 'success',
      zh: '已是最新版本',
      en: 'Already up to date',
    },
    {
      result: 'unsupported',
      copyKey: 'pwaUpdate.updateUnavailable',
      theme: 'error',
      zh: '暂时无法检查，请稍后重试',
      en: 'Cannot check right now. Please try again later.',
    },
    {
      result: 'error',
      copyKey: 'pwaUpdate.updateUnavailable',
      theme: 'error',
      zh: '暂时无法检查，请稍后重试',
      en: 'Cannot check right now. Please try again later.',
    },
  ];

  it.each(cases)('maps $result to $copyKey with $theme toast', (testCase) => {
    expect(resolveUpdateNotice(testCase.result)).toEqual({
      copyKey: testCase.copyKey,
      theme: testCase.theme,
    });

    setLocale('zh-CN');
    expect(i18n.global.t(testCase.copyKey)).toBe(testCase.zh);
    setLocale('en-US');
    expect(i18n.global.t(testCase.copyKey)).toBe(testCase.en);
  });
});

describe('Test environment banner behavior', () => {
  it('is visible only for the test build', () => {
    expect(shouldShowTestEnvBanner('test')).toBe(true);
    expect(shouldShowTestEnvBanner('product')).toBe(false);
    expect(shouldShowTestEnvBanner(undefined)).toBe(false);
  });
});
