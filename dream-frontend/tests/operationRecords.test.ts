/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import {
  buildOperationRecordsQuery,
  resolveOperationRecordRange,
  shouldShowMonitorExpand,
  visibleMonitorFacets,
} from '../src/utils/operationRecords';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

const makeFacets = (count: number) =>
  Array.from({ length: count }, (_, idx) => ({
    operatorId: `acc_${String(idx + 1).padStart(8, '0')}`,
    operatorName: `Monitor ${idx + 1}`,
    count: 10 - idx,
  }));

describe('operation record range resolution', () => {
  it('leaves 7d unbounded so the server applies its default window', () => {
    expect(resolveOperationRecordRange('7d', '2026-12-10')).toEqual({});
  });

  it('resolves 30d as an inclusive 30-day window ending today', () => {
    expect(resolveOperationRecordRange('30d', '2026-12-10')).toEqual({
      from: '2026-11-11',
      to: '2026-12-10',
    });
  });

  it('resolves all from 2000-01-01 through today', () => {
    expect(resolveOperationRecordRange('all', '2026-12-10')).toEqual({
      from: '2000-01-01',
      to: '2026-12-10',
    });
  });

  it('handles month and year boundaries without timezone drift', () => {
    expect(resolveOperationRecordRange('30d', '2026-01-05')).toEqual({
      from: '2025-12-07',
      to: '2026-01-05',
    });
  });
});

describe('buildOperationRecordsQuery', () => {
  it('defaults to the 7d preset with no date bounds', () => {
    expect(buildOperationRecordsQuery({ todayUtc8: '2026-12-10' })).toEqual({});
  });

  it('passes category, sort, monitor, page and pageSize through', () => {
    expect(
      buildOperationRecordsQuery({
        range: '30d',
        category: 'SUBSTITUTION',
        sort: 'oldest',
        monitorId: 'acc_00000001',
        page: 3,
        pageSize: 10,
        todayUtc8: '2026-12-10',
      })
    ).toEqual({
      from: '2026-11-11',
      to: '2026-12-10',
      category: 'SUBSTITUTION',
      sort: 'oldest',
      monitorId: 'acc_00000001',
      page: 3,
      pageSize: 10,
    });
  });

  it('omits unbounded and optional values', () => {
    expect(
      buildOperationRecordsQuery({ range: 'all', sort: 'newest', todayUtc8: '2026-12-10' })
    ).toEqual({ from: '2000-01-01', to: '2026-12-10', sort: 'newest' });
  });
});

describe('operation record monitor facets', () => {
  it('shows only the first three server-ordered facets when collapsed', () => {
    const facets = makeFacets(5);
    const visible = visibleMonitorFacets(facets, false);
    expect(visible).toHaveLength(3);
    expect(visible.map((f) => f.operatorId)).toEqual([
      'acc_00000001',
      'acc_00000002',
      'acc_00000003',
    ]);
  });

  it('shows every facet when expanded without mutating the input', () => {
    const facets = makeFacets(5);
    const visible = visibleMonitorFacets(facets, true);
    expect(visible).toHaveLength(5);
    expect(facets).toHaveLength(5);
    expect(visible).not.toBe(facets);
  });

  it('pins a selected facet outside the top three to the end of the collapsed row', () => {
    const facets = makeFacets(5);
    const visible = visibleMonitorFacets(facets, false, 'acc_00000004');
    expect(visible).toHaveLength(4);
    expect(visible.map((f) => f.operatorId)).toEqual([
      'acc_00000001',
      'acc_00000002',
      'acc_00000003',
      'acc_00000004',
    ]);
    expect(facets).toHaveLength(5);
  });

  it('does not duplicate a selected facet already within the top three', () => {
    const facets = makeFacets(5);
    const visible = visibleMonitorFacets(facets, false, 'acc_00000002');
    expect(visible).toHaveLength(3);
    expect(visible.map((f) => f.operatorId)).toEqual([
      'acc_00000001',
      'acc_00000002',
      'acc_00000003',
    ]);
  });

  it('ignores a selected id that is not among the facets', () => {
    const facets = makeFacets(5);
    const visible = visibleMonitorFacets(facets, false, 'acc_missing');
    expect(visible).toHaveLength(3);
  });

  it('returns all facets when three or fewer exist', () => {
    expect(visibleMonitorFacets(makeFacets(2), false)).toHaveLength(2);
    expect(visibleMonitorFacets([], false)).toEqual([]);
  });

  it('only offers the expand toggle when more than three facets exist', () => {
    expect(shouldShowMonitorExpand(makeFacets(4))).toBe(true);
    expect(shouldShowMonitorExpand(makeFacets(3))).toBe(false);
    expect(shouldShowMonitorExpand([])).toBe(false);
  });
});

describe('operation records view wiring', () => {
  const source = readSource('src/views/attendance/OperationRecordsView.vue');

  it('renders server items directly instead of client-side filtering and sorting', () => {
    expect(source).not.toContain('displayedItems');
    expect(source).not.toContain('actionTypeFilter');
    expect(source).not.toContain('contextJson');
    expect(source).toContain('v-for="rec in items"');
  });

  it('uses the server total and navigation contract', () => {
    expect(source).toContain('total.value = res.total');
    expect(source).toContain('items.value.length < res.total');
    expect(source).toContain("t('m3b.operationRecordsCount', { n: total })");
    expect(source).toContain('rec.isCrossHighTier === true');
    expect(source).toContain('hasScheduleTarget(rec)');
    expect(source).toContain('buildOperationRecordsQuery');
  });

  it('defaults the time range to 7d', () => {
    expect(source).toContain("ref<OperationRecordRange>('7d')");
  });

  it('advances the page cursor only after a successful load-more response', () => {
    expect(source).toContain('page.value = requestedPage');
    expect(source).not.toContain('page.value += 1');
  });

  it('renders admin monitor facets with top-3 collapse/expand controls', () => {
    expect(source).toContain('monitorFacets');
    expect(source).toContain('visibleMonitorFacets');
    expect(source).toContain('shouldShowMonitorExpand');
    expect(source).toContain('operationRecordsExpandMonitors');
    expect(source).toContain('operationRecordsCollapseMonitors');
    expect(source).toContain('res.monitorFacets ?? []');
    expect(source).toContain(':aria-pressed="selectedMonitorId === \'\'"');
    expect(source).toContain(':aria-pressed="selectedMonitorId === facet.operatorId"');
  });

  it('no longer fetches monitors through the drawer select filter', () => {
    expect(source).not.toContain('listAdminMonitors');
    expect(source).not.toContain('DreamDrawerSelect');
    expect(source).not.toContain('monitorOptions');
  });
});
