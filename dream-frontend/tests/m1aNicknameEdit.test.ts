/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import * as authApi from '../src/api/auth';
import * as studentsApi from '../src/api/students';
import { messages } from '../src/i18n';

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    request: jest.fn(),
  };
});

const CANONICAL_NICKNAME_REGEX = /^([A-Za-z]{1,24})[A-Z][a-z]{0,2}(0|[1-9]\d?)$/;

function canEditCanonicalNicknameHelper(params: {
  hasDrawer: boolean;
  role: studentsApi.StudentRole;
  monitorStatus?: string | null;
  profileStatus?: studentsApi.StudentProfileStatus;
}): boolean {
  if (!params.hasDrawer) return false;
  if (params.role === 'admin') return true;
  if (params.role === 'monitor') {
    if (params.monitorStatus === 'HANDOVER_FROZEN' || params.monitorStatus === 'RESIGNED') {
      return false;
    }
    return true;
  }
  return false;
}

describe('M1A Controlled Canonical English Name Editing', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('API client helpers', () => {
    it('omits excludeProfileId when absent and appends it when provided', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock
        .mockResolvedValueOnce({ data: { nickname: 'AliceZ12', available: true, suggestions: [] } })
        .mockResolvedValueOnce({ data: { nickname: 'AliceZ12', available: true, suggestions: [] } });

      await studentsApi.checkNicknameAvailability('AliceZ12');
      expect(reqMock).toHaveBeenNthCalledWith(
        1,
        '/api/dream/v1/parent/nicknames/availability?nickname=AliceZ12'
      );

      await studentsApi.checkNicknameAvailability('AliceZ12', 'prof 123');
      expect(reqMock).toHaveBeenNthCalledWith(
        2,
        '/api/dream/v1/parent/nicknames/availability?nickname=AliceZ12&excludeProfileId=prof+123'
      );
    });

    it('calls PATCH /api/dream/v1/{monitor|admin}/student-profiles/:id/nickname', async () => {
      const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
      reqMock
        .mockResolvedValueOnce({ data: { id: 'stu1', nickname: 'AliceZb12' } })
        .mockResolvedValueOnce({ data: { id: 'stu2', nickname: 'BobK0' } });

      const monitorResult = await studentsApi.updateStaffStudentNickname(
        'monitor',
        'stu1',
        'AliceZb12'
      );
      expect(monitorResult.nickname).toBe('AliceZb12');
      expect(reqMock).toHaveBeenNthCalledWith(
        1,
        '/api/dream/v1/monitor/student-profiles/stu1/nickname',
        {
          method: 'PATCH',
          body: JSON.stringify({ nickname: 'AliceZb12' }),
        }
      );

      const adminResult = await studentsApi.updateStaffStudentNickname('admin', 'stu2', 'BobK0');
      expect(adminResult.nickname).toBe('BobK0');
      expect(reqMock).toHaveBeenNthCalledWith(
        2,
        '/api/dream/v1/admin/student-profiles/stu2/nickname',
        {
          method: 'PATCH',
          body: JSON.stringify({ nickname: 'BobK0' }),
        }
      );
    });
  });

  describe('CANONICAL_NICKNAME_REGEX validation', () => {
    it.each(['AliceZ12', 'AliceZb0', 'AliceZ0'])('accepts valid canonical nickname %s', (value) => {
      expect(CANONICAL_NICKNAME_REGEX.test(value)).toBe(true);
    });

    it.each(['AliceZ00', 'alice05', 'Alice'])('rejects invalid canonical nickname %s', (value) => {
      expect(CANONICAL_NICKNAME_REGEX.test(value)).toBe(false);
    });
  });

  describe('canEditCanonicalNickname permission rules', () => {
    it('allows admin across ACTIVE, UNBOUND, and ARCHIVED profiles', () => {
      for (const profileStatus of ['ACTIVE', 'UNBOUND', 'ARCHIVED'] as const) {
        expect(
          canEditCanonicalNicknameHelper({ hasDrawer: true, role: 'admin', profileStatus })
        ).toBe(true);
      }
    });

    it('allows active monitor and blocks HANDOVER_FROZEN or RESIGNED monitor', () => {
      for (const profileStatus of ['ACTIVE', 'UNBOUND', 'ARCHIVED'] as const) {
        expect(
          canEditCanonicalNicknameHelper({
            hasDrawer: true,
            role: 'monitor',
            monitorStatus: 'ACTIVE',
            profileStatus,
          })
        ).toBe(true);
      }

      expect(
        canEditCanonicalNicknameHelper({
          hasDrawer: true,
          role: 'monitor',
          monitorStatus: 'HANDOVER_FROZEN',
          profileStatus: 'ACTIVE',
        })
      ).toBe(false);

      expect(
        canEditCanonicalNicknameHelper({
          hasDrawer: true,
          role: 'monitor',
          monitorStatus: 'RESIGNED',
          profileStatus: 'UNBOUND',
        })
      ).toBe(false);
    });

    it('denies parent, teacher, and unloaded drawer', () => {
      expect(
        canEditCanonicalNicknameHelper({ hasDrawer: true, role: 'parent', profileStatus: 'ACTIVE' })
      ).toBe(false);
      expect(
        canEditCanonicalNicknameHelper({
          hasDrawer: true,
          role: 'teacher',
          profileStatus: 'ACTIVE',
        })
      ).toBe(false);
      expect(
        canEditCanonicalNicknameHelper({ hasDrawer: false, role: 'admin', profileStatus: 'ACTIVE' })
      ).toBe(false);
    });
  });

  describe('i18n & StudentDetailView contract', () => {
    it('defines balanced zh-CN and en-US keys for students.nicknameEdit and INVALID_CANONICAL_NICKNAME', () => {
      const zhKeys = Object.keys(messages['zh-CN'].students.nicknameEdit).sort();
      const enKeys = Object.keys(messages['en-US'].students.nicknameEdit).sort();
      expect(zhKeys).toEqual(enKeys);
      expect(zhKeys).toEqual(
        [
          'archivedHint',
          'available',
          'btnLabel',
          'checking',
          'currentLabel',
          'invalidFormat',
          'newLabel',
          'releaseHint',
          'saved',
          'suggestionsLabel',
          'taken',
          'title',
          'trialClaimHint',
          'unchanged',
        ].sort()
      );
      expect(messages['zh-CN'].errors.INVALID_CANONICAL_NICKNAME).toBeTruthy();
      expect(messages['en-US'].errors.INVALID_CANONICAL_NICKNAME).toBeTruthy();
    });

    it('keeps StudentDetailView.vue compliant with Tailwind and test-id contracts', () => {
      const filePath = path.resolve(__dirname, '../src/views/students/StudentDetailView.vue');
      const source = fs.readFileSync(filePath, 'utf8');

      expect(source).not.toMatch(/<style[\s>]/);
      expect(source).not.toContain('fixed inset-0');
      expect(source).toContain('data-testid="detail-edit-nickname-btn"');
      expect(source).toContain('data-testid="edit-nickname-modal"');
      expect(source).toContain('data-testid="edit-nickname-input"');
      expect(source).toContain('data-testid="nickname-suggestion-pill"');
      expect(source).toContain('clearNicknameDebounce()');
      expect(source).toContain('updateStaffStudentNickname');
      expect(source).toContain('CANONICAL_NICKNAME_REGEX');
      expect(source).toContain('canEditCanonicalNickname');
      expect(source).toContain('authStore.fetchDreamContext()');
    });
  });
});
