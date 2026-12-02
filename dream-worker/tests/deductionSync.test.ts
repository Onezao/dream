/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { CreditDeductionRecord } from '@topeetop/dream-core';
import {
  createDeductionSyncHandler,
  DEDUCTION_SYNC_CRON,
  DEDUCTION_SYNC_JOB_KEY,
  DEDUCTION_SYNC_TIMEZONE,
  type DeductionSyncPort,
} from '../src/jobs/deductionSync.job.js';

function createSampleDeduction(
  overrides: Partial<CreditDeductionRecord> = {}
): CreditDeductionRecord {
  const createdAt = new Date('2026-11-28T10:00:00.000Z');
  return {
    id: 'ded_00000001',
    deductionKind: 'ONE_ON_ONE_MANUAL',
    studentProfileId: 'stu_00000001',
    classId: null,
    sourceTag: null,
    totalLessons: 2,
    totalPoints: 36,
    financeRemark: 'Offline WeChat refund',
    detailJson: [],
    operatorAccountId: 'acc_admin_1',
    isAdminFallback: true,
    disputeStatus: 'NONE',
    disputeNote: null,
    disputeRaisedAt: null,
    disputeResolvedBy: null,
    disputeResolvedAt: null,
    disputeDeadlineAt: new Date(createdAt.getTime() + 72 * 3600_000),
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

describe('M2B deductionSync job (dream-worker)', () => {
  it('exports expected TaskRelay cron metadata', () => {
    expect(DEDUCTION_SYNC_JOB_KEY).toBe('m2b-deduction-sync');
    expect(DEDUCTION_SYNC_CRON).toBe('*/10 * * * *');
    expect(DEDUCTION_SYNC_TIMEZONE).toBe('Asia/Shanghai');
  });

  it('skips safely when creditDeductionService is not initialized', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const handler = createDeductionSyncHandler(null);
    const result = await handler();
    expect(result).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it('paginates keyset sync and counts pending disputes & expired 72h windows', async () => {
    const nowMs = new Date('2026-12-01T12:00:00.000Z').getTime();
    const mockService: jest.Mocked<DeductionSyncPort> = {
      syncDeductions: jest
        .fn()
        .mockResolvedValueOnce({
          items: [
            createSampleDeduction({
              id: 'ded_00000001',
              disputeStatus: 'PENDING_MASTER_REVIEW',
            }),
            createSampleDeduction({
              id: 'ded_00000002',
              isAdminFallback: true,
              disputeStatus: 'NONE',
              disputeDeadlineAt: new Date('2026-12-01T10:00:00.000Z'),
            }),
          ],
          nextCursor: { ts: '2026-11-28T10:00:00.000Z', id: 'ded_00000002' },
          hasMore: true,
          serverTime: '2026-12-01T12:00:00.000Z',
        })
        .mockResolvedValueOnce({
          items: [
            createSampleDeduction({
              id: 'ded_00000003',
              isAdminFallback: true,
              disputeStatus: 'NONE',
              disputeDeadlineAt: new Date('2026-12-02T10:00:00.000Z'),
            }),
          ],
          nextCursor: null,
          hasMore: false,
          serverTime: '2026-12-01T12:00:00.000Z',
        }),
    };

    const handler = createDeductionSyncHandler(mockService, () => nowMs);
    const result = await handler();

    expect(mockService.syncDeductions).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      scannedCount: 3,
      pendingDisputeCount: 1,
      expiredDisputeWindowCount: 1,
      serverTime: '2026-12-01T12:00:00.000Z',
    });
  });
});
