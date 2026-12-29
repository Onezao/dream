/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';

const VIEW_PATH = path.resolve(__dirname, '../src/views/students/StudentListView.vue');
const viewSource = fs.readFileSync(VIEW_PATH, 'utf8');

function extractMatchesSearchQuery(canSeeRealName: boolean) {
  const start = viewSource.indexOf('function matchesSearchQuery(');
  const end = viewSource.indexOf('\nconst displayedStudents', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  const rawFn = viewSource
    .slice(start, end)
    .replace(
      'function matchesSearchQuery(student: RoleScopedStudentDto, query: string): boolean',
      'function matchesSearchQuery(student, query)'
    );

  const runner = new Function('visibility', `${rawFn}; return matchesSearchQuery;`);
  return runner({ value: { canSeeRealName } }) as (
    student: Record<string, unknown>,
    query: string
  ) => boolean;
}

function partitionAdminStudents(
  adminAllStudents: Array<{ id: string; status: string }>,
  inTrialSegment: Array<{ id: string }>
) {
  const start = viewSource.indexOf('const adminPartitionedSegments = computed');
  const end = viewSource.indexOf('\nconst adminSegmentTabs = computed', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);

  const bodyStart = viewSource.indexOf('() => {', start);
  const bodyEnd = viewSource.lastIndexOf('});', end);
  expect(bodyStart).toBeGreaterThan(start);
  expect(bodyEnd).toBeGreaterThan(bodyStart);

  const fnBody = viewSource
    .slice(bodyStart + '() => {'.length, bodyEnd)
    .replace(/:\s*AdminStudentDto\[\]/g, '');
  const runner = new Function(
    'adminAllStudents',
    'adminSegments',
    fnBody
  ) as (
    allRef: { value: Array<{ id: string; status: string }> },
    segmentsRef: { value: { inTrial: Array<{ id: string }> } }
  ) => Record<'active' | 'inTrial' | 'pendingClaim' | 'archived', Array<{ id: string; status: string }>>;

  return runner(
    { value: adminAllStudents },
    { value: { inTrial: inTrialSegment } }
  );
}

describe('StudentListView Search, Admin Status Tabs & Search Clear Button', () => {
  describe('1A: Name-only search', () => {
    it('matches EmmyL14 for "Em" and excludes students whose contactInfo contains "em"', () => {
      const matchesSearchQuery = extractMatchesSearchQuery(true);
      const emmy = {
        id: 'stuEmmy001',
        nickname: 'EmmyL14',
        englishName: 'Emmy',
        realName: '小艾',
        contactInfo: 'emmy_parent_wx',
      };
      const walker = {
        id: 'stuWalker01',
        nickname: 'WalkerW8',
        englishName: 'Walker',
        realName: '小走',
        contactInfo: 'lilijiemei88',
      };
      const wilson = {
        id: 'stuWilson01',
        nickname: 'WilsonW10',
        englishName: 'Wilson',
        realName: '小威',
        contactInfo: 'lilijiemei88',
      };

      expect(matchesSearchQuery(emmy, 'Em')).toBe(true);
      expect(matchesSearchQuery(walker, 'Em')).toBe(false);
      expect(matchesSearchQuery(wilson, 'Em')).toBe(false);
      expect(matchesSearchQuery(walker, 'lilijiemei88')).toBe(false);
      expect(matchesSearchQuery(walker, '小走')).toBe(true);
    });

    it('ignores realName when canSeeRealName is false (teacher role)', () => {
      const matchesSearchQuery = extractMatchesSearchQuery(false);
      const student = {
        id: 'stuWalker01',
        nickname: 'WalkerW8',
        englishName: 'Walker',
        realName: '小走',
        contactInfo: 'lilijiemei88',
      };

      expect(matchesSearchQuery(student, '小走')).toBe(false);
      expect(matchesSearchQuery(student, 'walk')).toBe(true);
      expect(matchesSearchQuery(student, 'lilijiemei88')).toBe(false);
    });

    it('removes contact info matching from matchesSearchQuery source and updates i18n placeholders', () => {
      const start = viewSource.indexOf('function matchesSearchQuery(');
      const end = viewSource.indexOf('\nconst displayedStudents', start);
      const fnSource = viewSource.slice(start, end);
      expect(fnSource).not.toContain('resolveStudentContact');
      expect(fnSource).not.toContain('canSeeContactInfo');

      setLocale('zh-CN');
      expect(i18n.global.t('students.searchTrialPlaceholder')).toBe('搜索规范英文名或小名');

      setLocale('en-US');
      expect(i18n.global.t('students.searchTrialPlaceholder')).toBe(
        'Search canonical English name or pet name'
      );
      setLocale('zh-CN');
    });
  });

  describe('2A: Admin status tabs cover all students disjointly', () => {
    it('includes non-trial-claimed ACTIVE students (EmmyL14) and non-trial ARCHIVED students', () => {
      const all = [
        { id: 'emmy', status: 'ACTIVE', claimedAt: null },
        { id: 'claimedActive', status: 'ACTIVE', claimedAt: '2026-12-01T00:00:00Z' },
        { id: 'trialActive', status: 'UNBOUND' },
        { id: 'pendingUnbound', status: 'UNBOUND' },
        { id: 'officialArchived', status: 'ARCHIVED', archiveReason: 'PAUSED' },
        { id: 'trialExpired', status: 'ARCHIVED', archiveReason: 'TRIAL_EXPIRED' },
      ];
      const inTrialSegment = [{ id: 'trialActive' }];

      const partitioned = partitionAdminStudents(all, inTrialSegment);

      expect(partitioned.active.map((s) => s.id)).toEqual(['emmy', 'claimedActive']);
      expect(partitioned.inTrial.map((s) => s.id)).toEqual(['trialActive']);
      expect(partitioned.pendingClaim.map((s) => s.id)).toEqual(['pendingUnbound']);
      expect(partitioned.archived.map((s) => s.id)).toEqual([
        'officialArchived',
        'trialExpired',
      ]);

      const totalCount =
        partitioned.active.length +
        partitioned.inTrial.length +
        partitioned.pendingClaim.length +
        partitioned.archived.length;
      expect(totalCount).toBe(all.length);
    });

    it('orders admin tabs as all | active | inTrial | pendingClaim | archived and maps legacy segment=converted', () => {
      expect(viewSource).toContain(
        "const VALID_ADMIN_TABS: readonly AdminTabKey[] = [\n  'all',\n  'active',\n  'inTrial',\n  'pendingClaim',\n  'archived',\n];"
      );
      expect(viewSource).toContain("const normalizedSegment = rawSegment === 'converted' ? 'active' : rawSegment;");

      const tabsStart = viewSource.indexOf('const adminSegmentTabs = computed');
      const tabsEnd = viewSource.indexOf('\nconst monitorRelationTabs', tabsStart);
      const tabsSource = viewSource.slice(tabsStart, tabsEnd);
      const order = ["'all'", "'active'", "'inTrial'", "'pendingClaim'", "'archived'"];
      let prevIdx = -1;
      for (const token of order) {
        const idx = tabsSource.indexOf(`value: ${token}`);
        expect(idx).toBeGreaterThan(prevIdx);
        prevIdx = idx;
      }
      expect(tabsSource).toContain("t('students.status.ACTIVE')");
      expect(tabsSource).not.toContain('adminSegments.value.');
    });
  });

  describe('3: Duplicate clear button fix on search input', () => {
    it('uses type="text" and inputmode="search" with clearable instead of type="search"', () => {
      const inputStart = viewSource.indexOf('v-model="searchQuery"');
      expect(inputStart).toBeGreaterThan(-1);
      const inputBlock = viewSource.slice(Math.max(0, inputStart - 40), inputStart + 220);

      expect(inputBlock).toContain('type="text"');
      expect(inputBlock).toContain('inputmode="search"');
      expect(inputBlock).toContain('clearable');
      expect(inputBlock).not.toContain('type="search"');
    });
  });
});
