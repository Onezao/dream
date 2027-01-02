/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { i18n, setLocale } from '../src/i18n';

const reqMock = jest.fn();

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    request: (...args: unknown[]) => reqMock(...args),
  };
});

import * as invitesApi from '../src/api/invites';

describe('Invite links API client contract', () => {
  beforeEach(() => {
    reqMock.mockReset();
  });

  it('calls public inspect and register endpoints with normalized email', async () => {
    reqMock.mockResolvedValueOnce({
      valid: true,
      status: 'UNUSED',
      targetRoleHint: 'teacher',
      defaultLocale: 'en-US',
    });

    const inspectRes = await invitesApi.inspectInvitePublic('tok_abc 123');
    expect(inspectRes.targetRoleHint).toBe('teacher');
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/public/invites/tok_abc%20123', {
      method: 'GET',
    });

    reqMock.mockResolvedValueOnce({
      accountId: 'acc1',
      email: 'teacher@example.com',
      nickname: 'Alice',
      targetRoleHint: 'teacher',
      defaultLocale: 'en-US',
      teacherProfileId: 'tch1',
    });

    await invitesApi.registerWithInvite('tok_abc', {
      nickname: 'Alice',
      email: '  Teacher@Example.COM ',
      password: 'Password1!',
      verificationCode: '123456',
      agreements: [
        { key: 'user_agreement', version: 1 },
        { key: 'privacy_policy', version: 1 },
      ],
    });
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/public/invites/tok_abc/register', {
      method: 'POST',
      body: JSON.stringify({
        nickname: 'Alice',
        email: 'teacher@example.com',
        password: 'Password1!',
        verificationCode: '123456',
        agreements: [
          { key: 'user_agreement', version: 1 },
          { key: 'privacy_policy', version: 1 },
        ],
      }),
    });
  });

  it('calls staff invite list, create, update note, and revoke endpoints', async () => {
    reqMock.mockResolvedValueOnce({
      data: { items: [], total: 0, page: 1, pageSize: 20 },
    });
    await invitesApi.listStaffInvites({ page: 1, pageSize: 20, status: 'UNUSED', q: '  Mrs  ' });
    expect(reqMock).toHaveBeenCalledWith(
      '/api/dream/v1/staff/invites?page=1&pageSize=20&status=UNUSED&q=Mrs',
      { method: 'GET' }
    );

    reqMock.mockResolvedValueOnce({
      data: {
        id: 'inv1',
        inviteToken: 'tok1',
        inviteUrl: '/register?inv=tok1',
        targetRoleHint: 'parent',
        internalNote: 'Mrs. Zhang',
        status: 'UNUSED',
        createdAt: '2027-01-02T00:00:00.000Z',
      },
    });
    await invitesApi.createStaffInvite({
      targetRoleHint: 'parent',
      internalNote: '  Mrs. Zhang  ',
    });
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/staff/invites', {
      method: 'POST',
      body: JSON.stringify({
        targetRoleHint: 'parent',
        internalNote: 'Mrs. Zhang',
      }),
    });

    reqMock.mockResolvedValueOnce({ data: { id: 'inv1', internalNote: 'Updated' } });
    await invitesApi.updateStaffInviteNote('inv1', '  Updated  ');
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/staff/invites/inv1/note', {
      method: 'PATCH',
      body: JSON.stringify({ internalNote: 'Updated' }),
    });

    reqMock.mockResolvedValueOnce({ data: { id: 'inv1', status: 'REVOKED' } });
    await invitesApi.revokeStaffInvite('inv1');
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/staff/invites/inv1/revoke', {
      method: 'POST',
    });
  });
});

describe('Invite links & Teacher INACTIVE UI contracts', () => {
  const read = (relPath: string) => fs.readFileSync(path.resolve(__dirname, relPath), 'utf8');

  it('wires RegisterView sessionStorage persistence, URL write-back, escape hatch, auto en-US, and preloaded captcha', () => {
    const src = read('../src/views/RegisterView.vue');
    expect(src).toContain("const PENDING_INVITE_STORAGE_KEY = 'dream_pending_invite_token'");
    expect(src).toContain('sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY');
    expect(src).toContain('sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY)');
    expect(src).toContain('router.replace({ query: { ...route.query, inv:');
    expect(src).toContain('invite-escape-btn');
    expect(src).toContain('switchToRegularRegistration');
    expect(src).toContain("result.targetRoleHint === 'teacher' && !userManuallyChangedLocale.value");
    expect(src).toContain("setLocale('en-US')");
    expect(src).toContain('inline-captcha-box');
    expect(src).toContain('fetchCaptcha()');
    expect(src).toContain('registerWithInvite(');
    expect(src).toContain('inviteToken: activeInviteToken.value');
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');
  });

  it('wires AccountInviteManagementView with pure Tailwind, UI primitives, private note isolation, and teacher link', () => {
    const src = read('../src/views/staff/AccountInviteManagementView.vue');
    expect(src).toContain("value: 'UNUSED'");
    expect(src).toContain("value: 'USED'");
    expect(src).toContain("value: 'ALL'");
    expect(src).toContain('300');
    expect(src).toContain("route.query.preset === 'teacher'");
    expect(src).toContain('DreamModal');
    expect(src).toContain('DreamFormInput');
    expect(src).toContain('DreamButton');
    expect(src).toContain('DreamCard');
    expect(src).toContain('buildInviteGuideMessage');
    expect(src).toContain('goTeacherProfileEdit');
    expect(src).toContain("item.status !== 'REVOKED' && !isMonitorFrozen");
    expect(src).not.toContain('<style');
    expect(src).not.toContain('fixed inset-0');

    // Share message helper must never interpolate internalNote
    const fnStart = src.indexOf('function buildInviteGuideMessage');
    const fnEnd = src.indexOf('async function copyText');
    const guideFn = src.slice(fnStart, fnEnd).replace(/\/\/[^\n]*/g, '');
    expect(guideFn).not.toContain('internalNote');
  });

  it('registers /admin/invites and /monitor/invites routes and adds TeacherHomeView INACTIVE banner', () => {
    const routerSrc = read('../src/router/index.ts');
    expect(routerSrc).toContain("path: '/admin/invites'");
    expect(routerSrc).toContain("path: '/monitor/invites'");
    expect(routerSrc).toContain('AccountInviteManagementView');

    const profileSrc = read('../src/views/ProfileView.vue');
    expect(profileSrc).toContain("to: '/admin/invites'");
    expect(profileSrc).toContain("to: '/monitor/invites'");

    const teacherHomeSrc = read('../src/views/workspace/TeacherHomeView.vue');
    expect(teacherHomeSrc).toContain('teacher-inactive-banner');
    expect(teacherHomeSrc).toContain("status === 'INACTIVE'");
  });

  it('wires TeacherDirectoryView and TeacherFormView for INACTIVE activation/deletion and invite entry', () => {
    const dirSrc = read('../src/views/staff/TeacherDirectoryView.vue');
    expect(dirSrc).toContain('invite-new-teacher-btn');
    expect(dirSrc).toContain('priceTierPendingBadge');
    expect(dirSrc).toContain("value: 'INACTIVE'");
    expect(dirSrc).not.toContain('PENDING_BIND');

    const formSrc = read('../src/views/staff/TeacherFormView.vue');
    expect(formSrc).toContain('activateInactiveTeacher');
    expect(formSrc).toContain('deleteInactiveTeacher');
    expect(formSrc).toContain('activationMissingFields');
    expect(formSrc).toContain('delete-inactive-teacher-btn');
    expect(formSrc).not.toContain('createMonitorTeacher');
    expect(formSrc).not.toContain('PENDING_BIND');
  });

  it('provides zh-CN and en-US i18n keys for invites and new error codes', () => {
    const errorCodes = [
      'INVITE_LINK_NOT_FOUND',
      'INVITE_LINK_ALREADY_USED',
      'INVITE_LINK_REVOKED',
      'INVITE_LINK_IN_PROGRESS',
      'INVITE_REGISTRATION_FINALIZE_FAILED',
      'TEACHER_NOT_INACTIVE',
      'TEACHER_INACTIVE_OPERATION_NOT_ALLOWED',
      'TEACHER_ACTIVATION_REQUIREMENTS_UNMET',
      'TEACHER_HAS_BUSINESS_RECORDS',
      'TEACHER_INACTIVE_READONLY',
      'RATE_LIMIT_EXCEEDED',
    ];
    for (const loc of ['zh-CN', 'en-US'] as const) {
      setLocale(loc);
      for (const code of errorCodes) {
        const msg = i18n.global.t(`errors.${code}`);
        expect(msg).not.toBe(`errors.${code}`);
        expect(msg.length).toBeGreaterThan(0);
      }
      expect(i18n.global.t('invites.pageTitle')).not.toBe('invites.pageTitle');
      expect(i18n.global.t('workspaceShell.teacher.inactiveBanner')).toContain(
        'being finalized by your coordinator'
      );
    }
  });
});
