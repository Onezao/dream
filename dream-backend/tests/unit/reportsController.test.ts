/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  EntityDisplayCacheService,
  MonitorProfileMapper,
  MonitorProfileRecord,
  ReportMetricFactMapper,
  ReportMetricFactRecord,
  ReportPeriodMapper,
  ReportPeriodRecord,
  ReportSourceMapper,
  SystemConfigService,
} from '@topeetop/dream-core';
import {
  createEntityDisplayAdapter,
  ReportsController,
} from '../../src/controllers/ReportsController.js';

function makeMonitorRecord(
  overrides: Partial<MonitorProfileRecord> & Pick<MonitorProfileRecord, 'id' | 'accountId' | 'displayName'>
): MonitorProfileRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    status: 'ACTIVE',
    isPlatformDirect: false,
    phone: null,
    wechatQrKey: null,
    handoverFrozenAt: null,
    handoverExpiresAt: null,
    appointedBy: 'acc_admin_01',
    appointedAt: now,
    resignedAt: null,
    resignedBy: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeFact(
  overrides: Partial<ReportMetricFactRecord> &
    Pick<ReportMetricFactRecord, 'scopeType' | 'scopeId' | 'domain' | 'metricKey'>
): ReportMetricFactRecord {
  const now = new Date('2026-12-15T00:00:00.000Z');
  return {
    id: 'rmf_00000001',
    periodType: 'WEEK',
    periodKey: '2026-W50',
    runId: 'run_00000001',
    valueNum: 0,
    valueJson: null,
    asOfAt: now,
    createdAt: now,
    ...overrides,
  };
}

describe('ReportsController display adapter & monitor custody filtering', () => {
  it('excludes isPlatformDirect=true monitors while mapping false/omitted monitors with isMonitor=true', async () => {
    const legacyMonitorWithoutFlag = {
      ...makeMonitorRecord({
        id: 'mon_legacy_1',
        accountId: 'acc_mon_legacy',
        displayName: 'Monitor Legacy',
      }),
    } as Record<string, unknown>;
    delete legacyMonitorWithoutFlag.isPlatformDirect;

    const monitors: MonitorProfileRecord[] = [
      makeMonitorRecord({
        id: 'mon_direct_1',
        accountId: 'acc_primary_admin',
        displayName: 'Platform Primary Admin',
        isPlatformDirect: true,
      }),
      makeMonitorRecord({
        id: 'mon_regular_1',
        accountId: 'acc_mon_alpha',
        displayName: 'Monitor Alpha',
        isPlatformDirect: false,
      }),
      legacyMonitorWithoutFlag as unknown as MonitorProfileRecord,
      makeMonitorRecord({
        id: 'mon_unrequested',
        accountId: 'acc_mon_other',
        displayName: 'Monitor Other',
        isPlatformDirect: false,
      }),
    ];

    const listAll = jest.fn(async () => monitors);
    const mockMonitorMapper = { listAll } as unknown as MonitorProfileMapper;
    const mockCacheService = {} as unknown as EntityDisplayCacheService;

    const adapter = createEntityDisplayAdapter(mockCacheService, mockMonitorMapper);
    expect(adapter.resolveMonitorDisplayByAccountIds).toBeDefined();

    const emptyMap = await adapter.resolveMonitorDisplayByAccountIds!([]);
    expect(emptyMap.size).toBe(0);
    expect(listAll).not.toHaveBeenCalled();

    const resolved = await adapter.resolveMonitorDisplayByAccountIds!([
      'acc_primary_admin',
      'acc_mon_alpha',
      'acc_mon_legacy',
    ]);

    expect(listAll).toHaveBeenCalledTimes(1);
    expect(resolved.has('acc_primary_admin')).toBe(false);
    expect(resolved.get('acc_mon_alpha')).toEqual({
      displayName: 'Monitor Alpha',
      isMonitor: true,
    });
    expect(resolved.get('acc_mon_legacy')).toEqual({
      displayName: 'Monitor Legacy',
      isMonitor: true,
    });
    expect(resolved.has('acc_mon_other')).toBe(false);
  });

  it('keeps platform-direct monitor holder metrics under PLATFORM_CUSTODY in ReportsController.getReport', async () => {
    const now = new Date('2026-12-15T00:00:00.000Z');
    const periodRecord: ReportPeriodRecord = {
      id: 'rpd_00000001',
      periodType: 'WEEK',
      periodKey: '2026-W50',
      periodStart: '2026-12-07',
      periodEnd: '2026-12-13',
      status: 'PUBLISHED',
      publishedRunId: 'run_00000001',
      publishedRunStartedAt: now,
      dictVersion: 1,
      asOfOccurrenceAt: now,
      asOfSettlementAt: now,
      asOfSnapshotAt: now,
      createdAt: now,
      updatedAt: now,
    };

    const facts: ReportMetricFactRecord[] = [
      makeFact({
        id: 'rmf_00000001',
        scopeType: 'HOLDER',
        scopeId: 'acc_primary_admin',
        domain: 'FINANCE',
        metricKey: 'consumed_points',
        valueNum: 300,
      }),
      makeFact({
        id: 'rmf_00000002',
        scopeType: 'HOLDER',
        scopeId: 'acc_mon_alpha',
        domain: 'FINANCE',
        metricKey: 'consumed_points',
        valueNum: 120,
      }),
    ];

    const mockReportSourceMapper = {
      checkTablesReady: jest.fn(async () => true),
    } as unknown as ReportSourceMapper;
    const mockReportPeriodMapper = {
      findByKey: jest
        .fn()
        .mockResolvedValueOnce(periodRecord)
        .mockResolvedValueOnce(null),
    } as unknown as ReportPeriodMapper;
    const mockReportFactMapper = {
      findPublishedFactsByPeriod: jest.fn(async () => facts),
    } as unknown as ReportMetricFactMapper;
    const mockSystemConfigService = {
      getGlobalCycleAnchorMonday: jest.fn(async () => '2026-11-30'),
    } as unknown as SystemConfigService;
    const mockCacheService = {
      getStudentDisplayByIds: jest.fn(async () => new Map()),
      getTeacherDisplayByIds: jest.fn(async () => new Map()),
      getClassDisplayByIds: jest.fn(async () => new Map()),
    } as unknown as EntityDisplayCacheService;
    const mockMonitorMapper = {
      listAll: jest.fn(async () => [
        makeMonitorRecord({
          id: 'mon_direct_1',
          accountId: 'acc_primary_admin',
          displayName: 'Platform Primary Admin',
          isPlatformDirect: true,
        }),
        makeMonitorRecord({
          id: 'mon_regular_1',
          accountId: 'acc_mon_alpha',
          displayName: 'Monitor Alpha',
          isPlatformDirect: false,
        }),
      ]),
    } as unknown as MonitorProfileMapper;

    const controller = new ReportsController({
      reportSourceMapper: mockReportSourceMapper,
      reportPeriodMapper: mockReportPeriodMapper,
      reportFactMapper: mockReportFactMapper,
      systemConfigService: mockSystemConfigService,
      entityDisplayCacheService: mockCacheService,
      monitorProfileMapper: mockMonitorMapper,
    });

    const request = {
      query: { period: 'weekly' },
      identity: {
        accountId: 'acc_primary_admin',
        primaryRole: 'admin',
        effectiveRoles: ['admin'],
        adminAccount: {
          id: 'adm_00000001',
          displayName: 'Primary Admin',
          isPermanentPrimary: true,
        },
        monitorProfile: null,
        teacherProfile: null,
      },
    } as unknown as FastifyRequest;

    let sentStatus = 0;
    let sentPayload: unknown;
    const reply = {
      status(code: number) {
        sentStatus = code;
        return this;
      },
      send(payload: unknown) {
        sentPayload = payload;
        return this;
      },
    } as unknown as FastifyReply;

    await controller.getReport(request, reply, 'ADMIN');

    expect(sentStatus).toBe(200);
    const report = sentPayload as {
      sections: {
        finance?: {
          monitorComparison?: Array<{
            holderAccountId: string;
            displayName: string;
            isPlatformCustody: boolean;
            consumedPoints: number;
          }>;
        };
      };
    };

    const comparisons = report.sections.finance?.monitorComparison ?? [];
    expect(comparisons).toEqual([
      expect.objectContaining({
        holderAccountId: 'acc_mon_alpha',
        displayName: 'Monitor Alpha',
        isPlatformCustody: false,
        consumedPoints: 120,
      }),
      expect.objectContaining({
        holderAccountId: '__PLATFORM__',
        displayName: 'PLATFORM_CUSTODY',
        isPlatformCustody: true,
        consumedPoints: 300,
      }),
    ]);
  });
});
