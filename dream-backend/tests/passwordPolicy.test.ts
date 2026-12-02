/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  assertPasswordComplexity,
  assertValidNickname,
  countPasswordCategories,
  DreamValidationService,
} from '../src/plugins/dreamValidation.service.js';
import { authBodyPolicyHook } from '../src/plugins/authBodyPolicy.js';

function createService(minLen = 8): DreamValidationService {
  const systemConfig = {
    getInt: jest.fn(async (_key: string, fallback?: number) => fallback ?? minLen),
  };
  return new DreamValidationService({ systemConfig: systemConfig as any });
}

function fakeRequest(method: string, url: string, body?: Record<string, unknown>): any {
  return { method, url, body };
}

async function expectHookError(
  method: string,
  url: string,
  body: Record<string, unknown>,
  errorCode: string
): Promise<void> {
  await expect(authBodyPolicyHook(fakeRequest(method, url, body), {} as any)).rejects.toMatchObject({
    errorCode,
    statusCode: 400,
  });
}

describe('DreamValidationService password length policy', () => {
  it('enforces only the minimum length so login stays backward compatible', async () => {
    const service = createService();
    await expect(service.validatePasswordPolicy('abcdefgh')).resolves.toBeUndefined();
    await expect(service.validatePasswordPolicy('12345678')).resolves.toBeUndefined();
    await expect(service.validatePasswordPolicy('!@#$%^&*')).resolves.toBeUndefined();
  });

  it('rejects passwords shorter than the configured minimum length', async () => {
    const service = createService();
    await expect(service.validatePasswordPolicy('abcdef1')).rejects.toMatchObject({
      errorCode: 'PASSWORD_TOO_SHORT',
      statusCode: 400,
    });
  });

  it('accepts an empty password without throwing (preserves base behavior)', async () => {
    const service = createService();
    await expect(service.validatePasswordPolicy('')).resolves.toBeUndefined();
  });

  it('throws ApiError instances with the expected status', async () => {
    const service = createService();
    try {
      await service.validatePasswordPolicy('abcdef1');
      throw new Error('Expected validatePasswordPolicy to reject');
    } catch (error) {
      expect(ApiError.isApiError(error)).toBe(true);
      expect((error as ApiError).statusCode).toBe(400);
      expect((error as ApiError).errorCode).toBe('PASSWORD_TOO_SHORT');
    }
  });
});

describe('Password complexity (2 of 3 categories)', () => {
  it('counts letters, digits, and special characters independently', () => {
    expect(countPasswordCategories('abcdefgh')).toBe(1);
    expect(countPasswordCategories('12345678')).toBe(1);
    expect(countPasswordCategories('!@#$%^&*')).toBe(1);
    expect(countPasswordCategories('abcdefg1')).toBe(2);
    expect(countPasswordCategories('abcdefg!')).toBe(2);
    expect(countPasswordCategories('1234567!')).toBe(2);
    expect(countPasswordCategories('Abcdef1!')).toBe(3);
  });

  it('rejects single-category passwords', () => {
    for (const password of ['abcdefgh', '12345678', '!@#$%^&*']) {
      expect(() => assertPasswordComplexity(password)).toThrow(ApiError);
    }
  });

  it('accepts any two categories', () => {
    for (const password of ['abcdefg1', 'abcdefg!', '1234567!', 'Abcdef1!']) {
      expect(() => assertPasswordComplexity(password)).not.toThrow();
    }
  });
});

describe('Nickname validation contract', () => {
  it('trims and accepts 1-30 Unicode code points', () => {
    expect(assertValidNickname('  小梦  ')).toBe('小梦');
    expect(assertValidNickname('a'.repeat(30))).toHaveLength(30);
  });

  it('rejects missing, empty, non-string, overlong, and control-character nicknames', () => {
    for (const value of [undefined, null, '', '   ', 123, 'a'.repeat(31), 'Bad\nName', 'Zero​Width']) {
      expect(() => assertValidNickname(value)).toThrow(ApiError);
    }
  });
});

describe('authBodyPolicyHook (password-writing routes only)', () => {
  it('validates and normalizes signup nickname plus password complexity', async () => {
    const body: Record<string, unknown> = {
      password: 'abcdefg1',
      data: { nickname: '  小梦  ' },
    };
    await expect(authBodyPolicyHook(fakeRequest('POST', '/api/auth/v1/signup', body), {} as any))
      .resolves.toBeUndefined();
    expect((body.data as Record<string, unknown>).nickname).toBe('小梦');
  });

  it('rejects signup without a nickname', async () => {
    await expectHookError('POST', '/api/auth/v1/signup', { password: 'abcdefg1' }, 'INVALID_NICKNAME');
    await expectHookError(
      'POST',
      '/api/auth/v1/signup',
      { password: 'abcdefg1', data: {} },
      'INVALID_NICKNAME'
    );
  });

  it('rejects weak signup, reset, and change-password payloads', async () => {
    await expectHookError(
      'POST',
      '/api/auth/v1/signup',
      { password: 'abcdefgh', data: { nickname: 'Alice' } },
      'PASSWORD_TOO_WEAK'
    );
    await expectHookError(
      'POST',
      '/api/auth/v1/reset-password',
      { newPassword: '12345678' },
      'PASSWORD_TOO_WEAK'
    );
    await expectHookError(
      'PUT',
      '/api/auth/v1/user',
      { oldPassword: 'old-pass1', newPassword: '!@#$%^&*' },
      'PASSWORD_TOO_WEAK'
    );
  });

  it('does not apply complexity to login', async () => {
    await expect(
      authBodyPolicyHook(
        fakeRequest('POST', '/api/auth/v1/token?grant_type=password', { password: 'abcdefgh' }),
        {} as any
      )
    ).resolves.toBeUndefined();
  });

  it('validates nickname on profile update but leaves avatar-only updates alone', async () => {
    await expectHookError(
      'PUT',
      '/api/auth/v1/user',
      { data: { nickname: 'x'.repeat(31) } },
      'INVALID_NICKNAME'
    );
    await expect(
      authBodyPolicyHook(
        fakeRequest('PUT', '/api/auth/v1/user', { data: { avatar: 'https://x/y.webp' } }),
        {} as any
      )
    ).resolves.toBeUndefined();
  });
});
