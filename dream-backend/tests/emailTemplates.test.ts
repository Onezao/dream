/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { EmailTemplateContext } from '@topeetop/auth-core';
import { dreamEmailTemplateRenderer } from '../src/plugins/emailTemplates.js';

describe('dreamEmailTemplateRenderer', () => {
  describe('verification_code', () => {
    it('renders zh-CN verification code email with code in subject, 36px font, and text summary', async () => {
      const ctx: EmailTemplateContext = {
        kind: 'verification_code',
        locale: 'zh-CN',
        appName: 'Dream',
        receiver: 'user@example.com',
        scenario: 'login',
        code: '482913',
        validitySeconds: 300,
      };

      const result = await dreamEmailTemplateRenderer(ctx);
      expect(result).toBeTruthy();
      expect(result!.subject).toContain('[DreamVip]');
      expect(result!.subject).toContain('482913');
      expect(result!.html).toContain('font-size:36px');
      expect(result!.html).toContain('482913');
      expect(result!.html).toContain('5 分钟');
      expect(result!.text).toContain('482913');
      expect(result!.text).toContain('5 分钟');
    });

    it('renders en-US verification code email with code in subject, 36px font, and text summary', async () => {
      const ctx: EmailTemplateContext = {
        kind: 'verification_code',
        locale: 'en-US',
        appName: 'Dream',
        receiver: 'user@example.com',
        scenario: 'signup',
        code: '905124',
        validitySeconds: 180,
      };

      const result = await dreamEmailTemplateRenderer(ctx);
      expect(result).toBeTruthy();
      expect(result!.subject).toContain('[DreamVip]');
      expect(result!.subject).toContain('905124');
      expect(result!.html).toContain('font-size:36px');
      expect(result!.html).toContain('905124');
      expect(result!.html).toContain('3 minutes');
      expect(result!.text).toContain('905124');
      expect(result!.text).toContain('3 minutes');
    });

    it('rounds validitySeconds up to at least 1 minute', async () => {
      const zeroRes = await dreamEmailTemplateRenderer({
        kind: 'verification_code',
        locale: 'en-US',
        appName: 'Dream',
        receiver: 'user@example.com',
        scenario: 'login',
        code: '111222',
        validitySeconds: 0,
      });
      expect(zeroRes!.html).toContain('1 minutes');
      expect(zeroRes!.text).toContain('1 minutes');

      const partialRes = await dreamEmailTemplateRenderer({
        kind: 'verification_code',
        locale: 'zh-CN',
        appName: 'Dream',
        receiver: 'user@example.com',
        scenario: 'login',
        code: '333444',
        validitySeconds: 61,
      });
      expect(partialRes!.html).toContain('2 分钟');
      expect(partialRes!.text).toContain('2 分钟');
    });
  });

  describe('email_verification', () => {
    it('renders zh-CN email verification button without raw fallback link copy', async () => {
      const link = 'https://dream.topee.top/verify?token=abc123';
      const result = await dreamEmailTemplateRenderer({
        kind: 'email_verification',
        locale: 'zh-CN',
        appName: 'Dream',
        receiver: 'user@example.com',
        action: 'signup',
        verificationLink: link,
      });

      expect(result).toBeTruthy();
      expect(result!.subject).toBe('[DreamVip] 验证您的邮箱');
      expect(result!.html).toContain(`<a href="${link}"`);
      expect(result!.html).toContain('验证邮箱');
      expect(result!.html).not.toContain('如果按钮无法点击');
      expect(result!.html).not.toContain('copy the link');
    });

    it('renders en-US email verification button without raw fallback link copy', async () => {
      const link = 'https://dream.topee.top/verify?token=xyz789';
      const result = await dreamEmailTemplateRenderer({
        kind: 'email_verification',
        locale: 'en-US',
        appName: 'Dream',
        receiver: 'user@example.com',
        action: 'email_change',
        verificationLink: link,
      });

      expect(result).toBeTruthy();
      expect(result!.subject).toBe('[DreamVip] Verify your email');
      expect(result!.html).toContain(`<a href="${link}"`);
      expect(result!.html).toContain('Verify Email');
      expect(result!.html).not.toContain('如果按钮无法点击');
      expect(result!.html.toLowerCase()).not.toContain('copy the link');
    });
  });

  describe('password_recovery', () => {
    it('renders zh-CN password recovery button with validity minutes and no raw fallback link copy', async () => {
      const link = 'https://dream.topee.top/reset?token=reset123';
      const result = await dreamEmailTemplateRenderer({
        kind: 'password_recovery',
        locale: 'zh-CN',
        appName: 'Dream',
        receiver: 'user@example.com',
        recoveryLink: link,
        validityMinutes: 15,
      });

      expect(result).toBeTruthy();
      expect(result!.subject).toBe('[DreamVip] 重置您的密码');
      expect(result!.html).toContain(`<a href="${link}"`);
      expect(result!.html).toContain('重置密码');
      expect(result!.html).toContain('15 分钟');
      expect(result!.html).not.toContain('如果按钮无法点击');
      expect(result!.html.toLowerCase()).not.toContain('copy the link');
    });

    it('renders en-US password recovery button with validity minutes and no raw fallback link copy', async () => {
      const link = 'https://dream.topee.top/reset?token=reset456';
      const result = await dreamEmailTemplateRenderer({
        kind: 'password_recovery',
        locale: 'en-US',
        appName: 'Dream',
        receiver: 'user@example.com',
        recoveryLink: link,
        validityMinutes: 30,
      });

      expect(result).toBeTruthy();
      expect(result!.subject).toBe('[DreamVip] Reset your password');
      expect(result!.html).toContain(`<a href="${link}"`);
      expect(result!.html).toContain('Reset Password');
      expect(result!.html).toContain('30 minutes');
      expect(result!.html).not.toContain('如果按钮无法点击');
      expect(result!.html.toLowerCase()).not.toContain('copy the link');
    });
  });

  describe('security sanitization', () => {
    it('escapes XSS payloads in verification code HTML', async () => {
      const xssCode = '<script>alert(1)</script>"\'&';
      const result = await dreamEmailTemplateRenderer({
        kind: 'verification_code',
        locale: 'en-US',
        appName: 'Dream',
        receiver: 'user@example.com',
        scenario: 'login',
        code: xssCode,
        validitySeconds: 120,
      });

      expect(result!.html).not.toContain('<script>');
      expect(result!.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(result!.html).toContain('&quot;');
      expect(result!.html).toContain('&amp;');
    });

    it('escapes XSS payloads in verificationLink and recoveryLink attributes', async () => {
      const xssLink = 'https://evil.example/?a=1&b="><script>alert(1)</script>\'';

      const verifyRes = await dreamEmailTemplateRenderer({
        kind: 'email_verification',
        locale: 'en-US',
        appName: 'Dream',
        receiver: 'user@example.com',
        action: 'signup',
        verificationLink: xssLink,
      });
      expect(verifyRes!.html).not.toContain('<script>');
      expect(verifyRes!.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(verifyRes!.html).toContain('&amp;b=&quot;&gt;');

      const resetRes = await dreamEmailTemplateRenderer({
        kind: 'password_recovery',
        locale: 'zh-CN',
        appName: 'Dream',
        receiver: 'user@example.com',
        recoveryLink: xssLink,
        validityMinutes: 10,
      });
      expect(resetRes!.html).not.toContain('<script>');
      expect(resetRes!.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(resetRes!.html).toContain('&amp;b=&quot;&gt;');
    });

    it('strips CR/LF from code in subject and caps subject length to 200 chars', async () => {
      const injectedCode = '123456\r\nBcc: attacker@evil.example\r\n' + '9'.repeat(250);
      const result = await dreamEmailTemplateRenderer({
        kind: 'verification_code',
        locale: 'en-US',
        appName: 'Dream',
        receiver: 'user@example.com',
        scenario: 'login',
        code: injectedCode,
        validitySeconds: 120,
      });

      expect(result!.subject).not.toMatch(/[\r\n]/);
      expect(result!.subject.length).toBeLessThanOrEqual(200);
    });
  });
});
