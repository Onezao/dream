/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import {
  buildOperationRecordsQuery,
  resolveOperationRecordRange,
} from '../src/utils/operationRecords';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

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
});
