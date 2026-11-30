/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale, type SupportedLocale } from '../src/i18n';

const FORBIDDEN_TECHNICAL_TERMS = [
  'WebP',
  'webp',
  '1:1',
  '正方形',
  'square',
  '压缩',
  'compress',
  'URL',
  '地址',
];

const AVATAR_COPY_KEYS = [
  'profile.modal.avatarHint',
  'profile.modal.avatarSuccess',
  'auth.profile.updateAvatar',
  'auth.profile.avatarEmpty',
] as const;

describe('Profile & Student Avatar Copy and UX Hygiene', () => {
  it.each<SupportedLocale>(['zh-CN', 'en-US'])(
    'removes technical jargon from avatar i18n copy in %s and omits avatarUrlLabel',
    (locale) => {
      setLocale(locale);

      for (const key of AVATAR_COPY_KEYS) {
        const value = i18n.global.t(key);
        expect(value).not.toBe(key);
        expect(value.trim().length).toBeGreaterThan(0);

        for (const term of FORBIDDEN_TECHNICAL_TERMS) {
          expect(value).not.toContain(term);
        }
      }

      const messages = i18n.global.getLocaleMessage(locale) as {
        auth?: { profile?: Record<string, unknown> };
      };
      expect(messages.auth?.profile?.avatarUrlLabel).toBeUndefined();
    }
  );

  it('verifies exact user-friendly zh-CN and en-US avatar strings', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('profile.modal.avatarHint')).toBe(
      '支持常见图片格式，选图后可拖动调整显示区域'
    );
    expect(i18n.global.t('profile.modal.avatarSuccess')).toBe('头像已裁剪完成');
    expect(i18n.global.t('auth.profile.updateAvatar')).toBe('更新头像');
    expect(i18n.global.t('auth.profile.avatarEmpty')).toBe('请先选择并上传头像图片');

    setLocale('en-US');
    expect(i18n.global.t('profile.modal.avatarHint')).toBe(
      'Choose a photo and adjust the framing area as needed'
    );
    expect(i18n.global.t('profile.modal.avatarSuccess')).toBe('Avatar photo ready');
    expect(i18n.global.t('auth.profile.updateAvatar')).toBe('Update Avatar');
    expect(i18n.global.t('auth.profile.avatarEmpty')).toBe(
      'Please select an avatar photo first'
    );
  });

  it('ensures ProfileView.vue does not expose avatar URL input or placeholder', () => {
    const profileViewPath = path.resolve(__dirname, '../src/views/ProfileView.vue');
    const content = fs.readFileSync(profileViewPath, 'utf8');

    expect(content).not.toContain('avatarUrlLabel');
    expect(content).not.toContain('type="url"');
    expect(content).not.toContain('st.topee.top');
  });

  it('ensures StudentCreateModal.vue does not format KB into avatarCroppedInfo', () => {
    const modalPath = path.resolve(__dirname, '../src/components/StudentCreateModal.vue');
    const content = fs.readFileSync(modalPath, 'utf8');

    expect(content).not.toMatch(/avatarCroppedInfo\.value\s*=.*KB/);
    expect(content).not.toContain('approxKb');
  });
});
