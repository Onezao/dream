/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  changeEmail,
  grantAdmin,
  login,
  lookupAdminCandidate,
  normalizeEmail,
  resetPassword,
  sendCode,
  signup,
} from '../src/api/auth';
import { lookupMonitorAccountByEmail, lookupTeacherAccountByEmail } from '../src/api/staff';
import { claimByEmail } from '../src/api/students';

describe('Email normalization in API layer', () => {
  let fetchMock: jest.Mock;
  const originalFetch = global.fetch;
  let mockStorage: Record<string, string>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockStorage = {};
    Object.defineProperty(global, 'localStorage', {
      value: {
        getItem: jest.fn((key: string) => mockStorage[key] || null),
        setItem: jest.fn((key: string, value: string) => {
          mockStorage[key] = value.toString();
        }),
        removeItem: jest.fn((key: string) => {
          delete mockStorage[key];
        }),
      },
      writable: true,
    });

    fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: {} }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  function lastRequestBody(): Record<string, unknown> {
    const lastCall = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    const init = lastCall[1] as RequestInit;
    return JSON.parse(String(init.body));
  }

  it('normalizes email helper input', () => {
    expect(normalizeEmail('  Teacher.One@Example.COM ')).toBe('teacher.one@example.com');
  });

  it('normalizes login email field', async () => {
    await login({ email: '  Teacher.One@Example.COM ', password: 'secret' });
    expect(lastRequestBody()).toEqual({
      email: 'teacher.one@example.com',
      password: 'secret',
    });
  });

  it('normalizes login account field when it contains @', async () => {
    await login({ account: '  Teacher.One@Example.COM ', password: 'secret' });
    expect(lastRequestBody()).toEqual({
      account: 'teacher.one@example.com',
      password: 'secret',
    });
  });

  it('leaves login account field unchanged when it is not an email', async () => {
    await login({ account: '  TeacherOne  ', password: 'secret' });
    expect(lastRequestBody()).toEqual({
      account: '  TeacherOne  ',
      password: 'secret',
    });
  });

  it('normalizes receiver for email sendCode and leaves sms receiver unchanged', async () => {
    await sendCode({
      receiver: '  Teacher.One@Example.COM ',
      channel: 'email',
      scenario: 'signup',
    });
    expect(lastRequestBody()).toEqual({
      receiver: 'teacher.one@example.com',
      channel: 'email',
      scenario: 'signup',
    });

    await sendCode({
      receiver: ' +86 13800000000 ',
      channel: 'sms',
      scenario: 'signup',
    });
    expect(lastRequestBody()).toEqual({
      receiver: ' +86 13800000000 ',
      channel: 'sms',
      scenario: 'signup',
    });
  });

  it('normalizes signup email', async () => {
    await signup({
      email: '  New.User@Example.COM ',
      password: 'secret',
      verificationCode: '123456',
    });
    expect(lastRequestBody()).toEqual({
      email: 'new.user@example.com',
      password: 'secret',
      verificationCode: '123456',
    });
  });

  it('normalizes resetPassword email', async () => {
    await resetPassword({
      email: '  Reset.User@Example.COM ',
      code: '123456',
      newPassword: 'new-secret',
    });
    expect(lastRequestBody()).toEqual({
      email: 'reset.user@example.com',
      code: '123456',
      newPassword: 'new-secret',
    });
  });

  it('normalizes changeEmail newEmail', async () => {
    await changeEmail({
      newEmail: '  Changed.User@Example.COM ',
      code: '123456',
      securityToken: 'token-1',
    });
    expect(lastRequestBody()).toEqual({
      newEmail: 'changed.user@example.com',
      code: '123456',
      securityToken: 'token-1',
    });
  });

  it('normalizes lookupAdminCandidate email', async () => {
    await lookupAdminCandidate('  Candidate@Example.COM ');
    expect(lastRequestBody()).toEqual({ email: 'candidate@example.com' });
  });

  it('normalizes grantAdmin email while preserving displayName and confirmText', async () => {
    await grantAdmin({
      email: '  New.Admin@Example.COM ',
      displayName: 'New Admin',
      confirmText: 'GRANT',
    });
    expect(lastRequestBody()).toEqual({
      email: 'new.admin@example.com',
      displayName: 'New Admin',
      confirmText: 'GRANT',
    });
  });

  it('normalizes staff lookups email', async () => {
    await lookupTeacherAccountByEmail('  Teacher@Example.COM ');
    expect(lastRequestBody()).toEqual({ email: 'teacher@example.com' });

    await lookupMonitorAccountByEmail('  Monitor@Example.COM ');
    expect(lastRequestBody()).toEqual({ email: 'monitor@example.com' });
  });

  it('normalizes claimByEmail email', async () => {
    await claimByEmail('monitor', 'student-1', '  Parent@Example.COM ');
    expect(lastRequestBody()).toEqual({ email: 'parent@example.com' });
  });
});
