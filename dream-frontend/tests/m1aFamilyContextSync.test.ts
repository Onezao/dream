/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import { useAuthStore } from '../src/stores/auth';
import * as authApi from '../src/api/auth';

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    getMeContext: jest.fn(),
  };
});

function extractFunctionBody(source: string, signature: string): string {
  const startIdx = source.indexOf(signature);
  if (startIdx === -1) {
    throw new Error(`Function signature not found: ${signature}`);
  }
  const openBraceIdx = source.indexOf('{', startIdx);
  if (openBraceIdx === -1) {
    throw new Error(`Opening brace not found for: ${signature}`);
  }
  let depth = 0;
  for (let i = openBraceIdx; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startIdx, i + 1);
      }
    }
  }
  throw new Error(`Unclosed function body for: ${signature}`);
}

describe('M1A Frontend Family Context Sync (StudentListView & CalendarView)', () => {
  const studentListViewSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/views/students/StudentListView.vue'),
    'utf8'
  );
  const studentCreateViewSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/views/students/StudentCreateView.vue'),
    'utf8'
  );
  const studentDetailViewSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/views/students/StudentDetailView.vue'),
    'utf8'
  );
  const calendarViewSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
    'utf8'
  );

  let mockStorage: Record<string, string>;

  beforeEach(() => {
    setActivePinia(createPinia());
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
  });

  it('StudentCreateView refreshes authStore.fetchDreamContext after official child create', () => {
    expect(studentCreateViewSrc).toContain("import { useAuthStore } from '../../stores/auth'");
    expect(studentCreateViewSrc).toContain('const authStore = useAuthStore()');

    const body = extractFunctionBody(
      studentCreateViewSrc,
      'async function submitOfficialStudent(): Promise<void>'
    );
    expect(body).toContain('createParentStudent');
    expect(body).toContain('await authStore.fetchDreamContext().catch(() => null)');
    expect(body).toContain('markClean()');
    expect(body).toContain('await router.replace(`/${role.value}/students/${created.id}`)');
  });

  it('StudentListView refreshes authStore.fetchDreamContext after self-claim', () => {
    const body = extractFunctionBody(studentListViewSrc, 'async function handleConfirmSelfClaim()');
    expect(body).toContain('confirmSelfClaim');
    expect(body).toContain('await loadStudents()');
    expect(body).toContain('await authStore.fetchDreamContext().catch(() => null)');
    expect(body.indexOf('await loadStudents()')).toBeLessThan(
      body.indexOf('await authStore.fetchDreamContext().catch(() => null)')
    );
  });

  it('StudentDetailView refreshes authStore.fetchDreamContext after parent archive/reactivate or child delete', () => {
    const body = extractFunctionBody(
      studentDetailViewSrc,
      'async function executeConfirmAction(): Promise<void>'
    );
    expect(body).toContain('archiveStudent');
    expect(body).toContain('reactivateStudent');
    expect(body).toContain('deleteParentStudent');
    expect(body).toContain("if (props.role === 'parent')");
    expect(body).toContain('await authStore.fetchDreamContext().catch(() => null)');
  });

  it('CalendarView refreshes authStore.fetchDreamContext in initCalendarView for family tab mode before checking familyChildren length', () => {
    const body = extractFunctionBody(
      calendarViewSrc,
      'async function initCalendarView(): Promise<void>'
    );

    const guardIdx = body.indexOf('if ((isFamilyTabMode.value || isParentOnly.value) && authStore.isLoggedIn)');
    const fetchIdx = body.indexOf('await authStore.fetchDreamContext().catch(() => null)');
    const loadOptionsIdx = body.indexOf('await loadOptions()');
    const familyModeBlockIdx = body.indexOf('if (isFamilyTabMode.value) {');
    const emptyCheckIdx = body.indexOf('if (familyChildren.value.length === 0)');

    expect(guardIdx).toBeGreaterThan(-1);
    expect(fetchIdx).toBeGreaterThan(guardIdx);
    expect(loadOptionsIdx).toBeGreaterThan(fetchIdx);
    expect(familyModeBlockIdx).toBeGreaterThan(loadOptionsIdx);
    expect(emptyCheckIdx).toBeGreaterThan(familyModeBlockIdx);
  });

  it('authStore.fetchDreamContext updates dreamContext.studentProfiles immediately from stale cache', async () => {
    const store = useAuthStore();
    store.token = 'jwt-parent-token';
    store.dreamContext = {
      accountId: 'acc_parent_01',
      emailMasked: 'p***@topee.top',
      nickname: 'ParentA',
      effectiveRoles: ['parent'],
      primaryRole: 'parent',
      studentProfiles: [],
      preferences: { locale: 'zh-CN' },
    };

    expect(store.dreamContext?.studentProfiles).toEqual([]);

    const getMeContextMock = authApi.getMeContext as jest.MockedFunction<typeof authApi.getMeContext>;
    getMeContextMock.mockResolvedValueOnce({
      data: {
        accountId: 'acc_parent_01',
        emailMasked: 'p***@topee.top',
        nickname: 'ParentA',
        effectiveRoles: ['parent'],
        primaryRole: 'parent',
        studentProfiles: [
          {
            id: 'stu_child_01',
            nickname: 'AliceZ8',
            realName: '小艾',
            age: 8,
            gender: 'female',
            status: 'ACTIVE',
            avatarKey: null,
          },
        ],
        preferences: { locale: 'zh-CN' },
      },
    } as never);

    await store.fetchDreamContext();

    expect(getMeContextMock).toHaveBeenCalledTimes(1);
    expect(store.dreamContext?.studentProfiles).toHaveLength(1);
    expect(store.dreamContext?.studentProfiles[0].id).toBe('stu_child_01');
    expect(store.dreamContext?.studentProfiles[0].nickname).toBe('AliceZ8');
  });

  it('satisfies UI hygiene gates and Topee copyright header on StudentListView.vue and CalendarView.vue', () => {
    const expectedHeader =
      '<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->';

    for (const src of [studentListViewSrc, calendarViewSrc]) {
      expect(src.startsWith(expectedHeader)).toBe(true);
      expect(src).not.toContain('<style');
      expect(src).not.toContain('<select');
      expect(src).not.toContain('text-slate-400');
      expect(src).not.toContain('fixed inset-0');
    }
  });
});
