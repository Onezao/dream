/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import { AuditLogMapper } from '../../src/db/AuditLogMapper.js';
import { SystemConfigMapper, SystemConfigRecord } from '../../src/db/SystemConfigMapper.js';
import { SystemConfigService } from '../../src/modules/shared/index.js';

function makeRecord(overrides: Partial<SystemConfigRecord>): SystemConfigRecord {
  return {
    id: 'cfg000000001',
    configKey: 'parent_leave_cutoff_hours',
    valueJson: 24,
    description: 'Leave cutoff hours',
    isEditable: true,
    isLockedImmutable: false,
    updatedBy: null,
    createdAt: new Date('2026-11-24T00:00:00Z'),
    updatedAt: new Date('2026-11-24T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

describe('SystemConfigService (Unit Tests)', () => {
  let mockClient: PoolClient;
  let mockDb: jest.Mocked<DatabaseService>;
  let mockConfigMapper: jest.Mocked<
    Pick<SystemConfigMapper, 'findAllActive' | 'findByKey' | 'updateMutableValue'>
  >;
  let mockAuditMapper: jest.Mocked<Pick<AuditLogMapper, 'append'>>;
  let nowMs: number;
  let service: SystemConfigService;

  beforeEach(() => {
    jest.clearAllMocks();
    nowMs = 60_000 * 1000;
    mockClient = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
    mockDb = {
      executeTx: jest.fn(async (cb: (client: PoolClient) => Promise<unknown>) => cb(mockClient)),
    } as unknown as jest.Mocked<DatabaseService>;

    mockConfigMapper = {
      findAllActive: jest.fn().mockResolvedValue([
        makeRecord({
          id: 'cfg_anchor01',
          configKey: 'global_4week_anchor_monday',
          valueJson: '2026-01-05',
          isEditable: false,
          isLockedImmutable: true,
        }),
        makeRecord({
          id: 'cfg_p0_plc01',
          configKey: 'parent_leave_cutoff_hours',
          valueJson: 24,
          isEditable: true,
          isLockedImmutable: false,
        }),
      ]),
      findByKey: jest.fn(),
      updateMutableValue: jest.fn(),
    };

    mockAuditMapper = {
      append: jest.fn().mockResolvedValue({ id: 'aud000000001' }),
    };

    service = new SystemConfigService({
      db: mockDb,
      systemConfigMapper: mockConfigMapper as unknown as SystemConfigMapper,
      auditLogMapper: mockAuditMapper as unknown as AuditLogMapper,
      now: () => nowMs,
    });
  });

  it('should cache listConfigs and getConfigValue within the same minute bucket', async () => {
    const list1 = await service.listConfigs();
    const list2 = await service.listConfigs();
    const anchor = await service.getConfigValue<string>('global_4week_anchor_monday');
    const cutoff = await service.getConfigValue<number>('parent_leave_cutoff_hours');

    expect(list1).toHaveLength(2);
    expect(list2).toHaveLength(2);
    expect(anchor).toBe('2026-01-05');
    expect(cutoff).toBe(24);
    expect(mockConfigMapper.findAllActive).toHaveBeenCalledTimes(1);

    await expect(service.getConfigValue('missing_key')).rejects.toMatchObject({
      statusCode: 404,
      errorCode: 'CONFIG_NOT_FOUND',
    });
  });

  it('should read corporate bank info from cache and return null for missing or malformed values', async () => {
    mockConfigMapper.findAllActive.mockResolvedValueOnce([
      makeRecord({
        id: 'cfg_corp_001',
        configKey: 'corporate_collection_account',
        valueJson: {
          accountName: 'Dream Education',
          bankName: 'Bank of China',
          accountNumber: '0000000000000000',
          remark: 'Dev seed',
        },
      }),
    ]);
    await expect(service.getCorporateBankInfo()).resolves.toEqual({
      accountName: 'Dream Education',
      bankName: 'Bank of China',
      accountNumber: '0000000000000000',
      remark: 'Dev seed',
    });

    // Fresh service (new minute cache) with no corporate key -> null, not CONFIG_NOT_FOUND.
    const missingService = new SystemConfigService({
      db: mockDb,
      systemConfigMapper: {
        ...mockConfigMapper,
        findAllActive: jest.fn().mockResolvedValue([]),
      } as unknown as SystemConfigMapper,
      auditLogMapper: mockAuditMapper as unknown as AuditLogMapper,
      now: () => nowMs,
    });
    await expect(missingService.getCorporateBankInfo()).resolves.toBeNull();

    const malformedService = new SystemConfigService({
      db: mockDb,
      systemConfigMapper: {
        ...mockConfigMapper,
        findAllActive: jest.fn().mockResolvedValue([
          makeRecord({
            id: 'cfg_corp_001',
            configKey: 'corporate_collection_account',
            valueJson: { accountName: 123, bankName: 'Bank of China' },
          }),
        ]),
      } as unknown as SystemConfigMapper,
      auditLogMapper: mockAuditMapper as unknown as AuditLogMapper,
      now: () => nowMs,
    });
    await expect(malformedService.getCorporateBankInfo()).resolves.toBeNull();
  });

  it('should reject updates to immutable or non-editable configs with 403 CONFIG_IMMUTABLE', async () => {
    mockConfigMapper.findByKey.mockResolvedValueOnce(
      makeRecord({
        id: 'cfg_anchor01',
        configKey: 'global_4week_anchor_monday',
        valueJson: '2026-01-05',
        isEditable: false,
        isLockedImmutable: true,
      })
    );

    await expect(
      service.updateMutableConfig(
        'global_4week_anchor_monday',
        '2026-02-02',
        'Try changing anchor',
        'adm000000001',
        'trace-1'
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'CONFIG_IMMUTABLE',
    });

    expect(mockDb.executeTx).not.toHaveBeenCalled();
  });

  it('should validate P0 mutable config schemas and reject invalid payloads with 400 VALIDATION_FAILED', async () => {
    mockConfigMapper.findByKey.mockResolvedValueOnce(
      makeRecord({
        id: 'cfg_p0_tbw01',
        configKey: 'temp_booking_window_days',
        valueJson: { minDays: 1, maxDays: 7 },
      })
    );

    await expect(
      service.updateMutableConfig(
        'temp_booking_window_days',
        { minDays: 10, maxDays: 3 },
        'Invalid window',
        'adm000000001'
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'VALIDATION_FAILED',
    });

    mockConfigMapper.findByKey.mockResolvedValueOnce(
      makeRecord({
        id: 'cfg_p0_taa01',
        configKey: 'teacher_anomaly_alert_threshold',
        valueJson: { rollingDays: 30, ratioLimit: 0.125, countLimit: 4 },
      })
    );

    await expect(
      service.updateMutableConfig(
        'teacher_anomaly_alert_threshold',
        { rollingDays: 30, ratioLimit: 1.5, countLimit: 4 },
        'Invalid ratio',
        'adm000000001'
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'VALIDATION_FAILED',
    });
  });

  it('should update mutable config in tx, append audit log, and invalidate cache', async () => {
    // Prime cache
    expect(await service.getConfigValue<number>('parent_leave_cutoff_hours')).toBe(24);
    expect(mockConfigMapper.findAllActive).toHaveBeenCalledTimes(1);

    const existing = makeRecord({
      id: 'cfg_p0_plc01',
      configKey: 'parent_leave_cutoff_hours',
      valueJson: 24,
    });
    const updated = makeRecord({
      id: 'cfg_p0_plc01',
      configKey: 'parent_leave_cutoff_hours',
      valueJson: 12,
      updatedBy: 'adm000000001',
    });

    mockConfigMapper.findByKey.mockResolvedValueOnce(existing);
    mockConfigMapper.updateMutableValue.mockResolvedValueOnce(updated);
    mockConfigMapper.findAllActive.mockResolvedValueOnce([updated]);

    const res = await service.updateMutableConfig(
      'parent_leave_cutoff_hours',
      12,
      'Holiday adjustment',
      'adm000000001',
      'trace-cfg-1'
    );

    expect(res.valueJson).toBe(12);
    expect(mockDb.executeTx).toHaveBeenCalledTimes(1);
    expect(mockConfigMapper.updateMutableValue).toHaveBeenCalledWith(
      'parent_leave_cutoff_hours',
      12,
      'adm000000001',
      mockClient
    );
    expect(mockAuditMapper.append).toHaveBeenCalledWith(
      {
        actorAccountId: 'adm000000001',
        module: 'M0A',
        action: 'SYSTEM_CONFIG_UPDATED',
        targetType: 'system_config',
        targetId: 'cfg_p0_plc01',
        beforeState: { configKey: 'parent_leave_cutoff_hours', valueJson: 24 },
        afterState: {
          configKey: 'parent_leave_cutoff_hours',
          valueJson: 12,
          reason: 'Holiday adjustment',
        },
        traceId: 'trace-cfg-1',
      },
      mockClient
    );

    // Cache must be invalidated so next read fetches updated value even in same minute bucket
    expect(await service.getConfigValue<number>('parent_leave_cutoff_hours')).toBe(12);
    expect(mockConfigMapper.findAllActive).toHaveBeenCalledTimes(2);
  });

  it('should accept a valid auto_renewal_urgent_remind_hours value (24-72) and persist it', async () => {
    const existing = makeRecord({
      id: 'cfg_rnwl_001',
      configKey: 'auto_renewal_urgent_remind_hours',
      valueJson: 48,
    });
    const updated = makeRecord({
      id: 'cfg_rnwl_001',
      configKey: 'auto_renewal_urgent_remind_hours',
      valueJson: 60,
      updatedBy: 'adm000000001',
    });

    mockConfigMapper.findByKey.mockResolvedValueOnce(existing);
    mockConfigMapper.updateMutableValue.mockResolvedValueOnce(updated);

    const res = await service.updateMutableConfig(
      'auto_renewal_urgent_remind_hours',
      60,
      'Peak season',
      'adm000000001',
      'trace-rnwl-1'
    );

    expect(res.valueJson).toBe(60);
    expect(mockConfigMapper.updateMutableValue).toHaveBeenCalledWith(
      'auto_renewal_urgent_remind_hours',
      60,
      'adm000000001',
      mockClient
    );
  });

  it('should reject an out-of-range auto_renewal_urgent_remind_hours value with 400 VALIDATION_FAILED', async () => {
    mockConfigMapper.findByKey.mockResolvedValueOnce(
      makeRecord({
        id: 'cfg_rnwl_001',
        configKey: 'auto_renewal_urgent_remind_hours',
        valueJson: 48,
      })
    );

    await expect(
      service.updateMutableConfig(
        'auto_renewal_urgent_remind_hours',
        100,
        'Out of range',
        'adm000000001'
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      errorCode: 'VALIDATION_FAILED',
    });

    expect(mockDb.executeTx).not.toHaveBeenCalled();
  });

  it('should accept valid trial_order_max_lessons values (1, 20, 50, 100) and persist with optional audit reason', async () => {
    const validCases: Array<{ value: number; reason?: string }> = [
      { value: 1, reason: 'Minimum cap' },
      { value: 20, reason: 'Post-promo reset' },
      { value: 50, reason: undefined },
      { value: 100, reason: 'Maximum cap' },
    ];

    for (const { value, reason } of validCases) {
      const existing = makeRecord({
        id: 'cfg_tril_001',
        configKey: 'trial_order_max_lessons',
        valueJson: 50,
      });
      const updated = makeRecord({
        id: 'cfg_tril_001',
        configKey: 'trial_order_max_lessons',
        valueJson: value,
        updatedBy: 'adm000000001',
      });

      mockConfigMapper.findByKey.mockResolvedValueOnce(existing);
      mockConfigMapper.updateMutableValue.mockResolvedValueOnce(updated);

      const res = await service.updateMutableConfig(
        'trial_order_max_lessons',
        value,
        reason,
        'adm000000001',
        `trace-tril-${value}`
      );

      expect(res.valueJson).toBe(value);
      expect(mockConfigMapper.updateMutableValue).toHaveBeenLastCalledWith(
        'trial_order_max_lessons',
        value,
        'adm000000001',
        mockClient
      );
      expect(mockAuditMapper.append).toHaveBeenLastCalledWith(
        {
          actorAccountId: 'adm000000001',
          module: 'M0A',
          action: 'SYSTEM_CONFIG_UPDATED',
          targetType: 'system_config',
          targetId: 'cfg_tril_001',
          beforeState: { configKey: 'trial_order_max_lessons', valueJson: 50 },
          afterState: {
            configKey: 'trial_order_max_lessons',
            valueJson: value,
            ...(reason ? { reason } : {}),
          },
          traceId: `trace-tril-${value}`,
        },
        mockClient
      );
    }
  });

  it('should reject invalid trial_order_max_lessons payloads with 400 VALIDATION_FAILED', async () => {
    const invalidPayloads: unknown[] = [0, -1, 20.5, 101, '50'];

    for (const badValue of invalidPayloads) {
      mockConfigMapper.findByKey.mockResolvedValueOnce(
        makeRecord({
          id: 'cfg_tril_001',
          configKey: 'trial_order_max_lessons',
          valueJson: 50,
        })
      );

      await expect(
        service.updateMutableConfig(
          'trial_order_max_lessons',
          badValue,
          'Invalid payload',
          'adm000000001'
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'VALIDATION_FAILED',
      });
    }

    expect(mockDb.executeTx).not.toHaveBeenCalled();
  });

  it('should read trial_order_max_lessons, fall back to 50 on missing/malformed values, and rethrow DB errors', async () => {
    const buildWithRows = (rows: SystemConfigRecord[]) =>
      new SystemConfigService({
        db: mockDb,
        systemConfigMapper: {
          ...mockConfigMapper,
          findAllActive: jest.fn().mockResolvedValue(rows),
        } as unknown as SystemConfigMapper,
        auditLogMapper: mockAuditMapper as unknown as AuditLogMapper,
        now: () => nowMs,
      });

    // Configured valid value
    const configuredService = buildWithRows([
      makeRecord({
        id: 'cfg_tril_001',
        configKey: 'trial_order_max_lessons',
        valueJson: 20,
      }),
    ]);
    await expect(configuredService.getTrialOrderMaxLessons()).resolves.toBe(20);

    // Missing key (CONFIG_NOT_FOUND) -> fallback 50
    const missingService = buildWithRows([]);
    await expect(missingService.getTrialOrderMaxLessons()).resolves.toBe(50);

    // Malformed / out-of-range values -> fallback 50
    for (const badValue of [0, 101, 12.5, 'abc', null, true]) {
      const malformedService = buildWithRows([
        makeRecord({
          id: 'cfg_tril_001',
          configKey: 'trial_order_max_lessons',
          valueJson: badValue,
        }),
      ]);
      await expect(malformedService.getTrialOrderMaxLessons()).resolves.toBe(50);
    }

    // DB / infrastructure error must propagate
    const failingService = new SystemConfigService({
      db: mockDb,
      systemConfigMapper: {
        ...mockConfigMapper,
        findAllActive: jest.fn().mockRejectedValue(new Error('db connection lost')),
      } as unknown as SystemConfigMapper,
      auditLogMapper: mockAuditMapper as unknown as AuditLogMapper,
      now: () => nowMs,
    });
    await expect(failingService.getTrialOrderMaxLessons()).rejects.toThrow('db connection lost');
  });
});
