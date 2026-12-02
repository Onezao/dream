/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');
}

describe('M0A V1.2 Registration Nickname UI & i18n', () => {
  it('adds a required nickname field before email and submits it via data.nickname', () => {
    const source = readSource('../src/views/RegisterView.vue');

    expect(source).toContain('v-model="formData.nickname"');
    expect(source).toContain("t('auth.register.nickname')");
    expect(source).toContain("t('auth.register.nicknamePlaceholder')");
    expect(source).toContain('validateNickname');
    expect(source).toMatch(/data:\s*\{\s*nickname:\s*formData\.nickname\.trim\(\)\s*\}/);

    const nicknameIndex = source.indexOf('v-model="formData.nickname"');
    const emailIndex = source.indexOf('v-model="formData.email"');
    expect(nicknameIndex).toBeGreaterThan(-1);
    expect(emailIndex).toBeGreaterThan(nicknameIndex);

    const submitNicknameCheck = source.indexOf('if (!validateNickname()) return;');
    const submitEmailCheck = source.indexOf(
      'if (!validateEmail()) return;',
      submitNicknameCheck
    );
    expect(submitNicknameCheck).toBeGreaterThan(-1);
    expect(submitEmailCheck).toBeGreaterThan(submitNicknameCheck);
  });

  it('defines nickname validation keys in both zh-CN and en-US', () => {
    const i18nSource = readSource('../src/i18n/index.ts');

    for (const key of [
      'nickname:',
      'nicknamePlaceholder:',
      'nicknameRequired:',
      'nicknameTooLong:',
    ]) {
      const occurrences = i18nSource.split(key).length - 1;
      expect(occurrences).toBeGreaterThanOrEqual(2);
    }
    expect(i18nSource).toContain('昵称');
    expect(i18nSource).toContain('Nickname');
  });

  it('enforces nickname length in both editors and maps auth error codes', () => {
    const registerSource = readSource('../src/views/RegisterView.vue');
    expect(registerSource).toContain(':maxlength="30"');

    const profileSource = readSource('../src/views/ProfileView.vue');
    expect(profileSource).toContain(':maxlength="30"');
    expect(profileSource).toContain("t('auth.profile.nicknameTooLong')");

    const i18nSource = readSource('../src/i18n/index.ts');
    for (const key of ['PASSWORD_TOO_WEAK:', 'PASSWORD_TOO_SHORT:', 'INVALID_NICKNAME:']) {
      const occurrences = i18nSource.split(key).length - 1;
      expect(occurrences).toBeGreaterThanOrEqual(2);
    }
  });

  it('persists nickname through account metadata instead of username', () => {
    const storeSource = readSource('../src/stores/auth.ts');
    const apiSource = readSource('../src/api/auth.ts');

    expect(storeSource).toContain('payload.data = { nickname: data.nickname };');
    expect(storeSource).not.toContain('username: data.nickname');
    expect(storeSource).toContain('await fetchAuthUser();');
    expect(storeSource).toContain('await fetchDreamContext();');
    expect(storeSource).toContain('raw_user_meta_data');
    expect(storeSource).toContain('const nickname = computed<string>');
    expect(apiSource).toMatch(/signup\(data: \{[\s\S]*?data\?: Record<string, unknown>;/);
    expect(apiSource).toContain('nickname?: string | null;');
  });
});
