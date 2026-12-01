/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import { SystemConfigMapper } from '../../src/db/index.js';

function createMockClient(): { client: PoolClient; queryMock: jest.Mock } {
  const queryMock = jest.fn();
  const client = {
    query: queryMock,
    release: jest.fn(),
  } as unknown as PoolClient;
  return { client, queryMock };
}

describe('SystemConfigMapper (DI Unit Tests)', () => {
  let mockDb: jest.Mocked<DatabaseService>;
  let mapper: SystemConfigMapper;

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb = {
      executeQuery: jest.fn(),
      getOne: jest.fn(),
    } as unknown as jest.Mocked<DatabaseService>;
    mapper = new SystemConfigMapper(mockDb);
  });

  it('findAllActive should query dream.system_configs with deleted_at IS NULL and map snake_case to camelCase', async () => {
    mockDb.executeQuery.mockResolvedValueOnce([
      {
        id: 'cfg_anchor01',
        config_key: 'global_4week_anchor_monday',
        value_json: '2026-01-05',
        description: 'Global 4-week cycle anchor Monday',
        is_editable: false,
        is_locked_immutable: true,
        updated_by: null,
        created_at: '2026-11-24T00:00:00Z',
        updated_at: '2026-11-24T00:00:00Z',
        deleted_at: null,
      },
      {
        id: 'cfg_p0_plc01',
        config_key: 'parent_leave_cutoff_hours',
        value_json: 24,
        description: 'Leave cutoff hours',
        is_editable: true,
        is_locked_immutable: false,
        updated_by: 'adm000000001',
        created_at: new Date('2026-11-24T01:00:00Z'),
        updated_at: new Date('2026-11-25T02:00:00Z'),
        deleted_at: null,
      },
    ]);

    const records = await mapper.findAllActive();

    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      id: 'cfg_anchor01',
      configKey: 'global_4week_anchor_monday',
      valueJson: '2026-01-05',
      description: 'Global 4-week cycle anchor Monday',
      isEditable: false,
      isLockedImmutable: true,
      updatedBy: null,
      createdAt: new Date('2026-11-24T00:00:00Z'),
      updatedAt: new Date('2026-11-24T00:00:00Z'),
      deletedAt: null,
    });
    expect(records[1].updatedBy).toBe('adm000000001');
    expect(records[1].isEditable).toBe(true);

    const [sql, params] = mockDb.executeQuery.mock.calls[0];
    expect(sql).toContain('FROM dream.system_configs');
    expect(sql).toContain('deleted_at IS NULL');
    expect(sql).toContain('ORDER BY config_key ASC');
    expect(params).toEqual([]);
  });

  it('findByKey should query dream.system_configs by config_key and return null when missing', async () => {
    mockDb.getOne.mockResolvedValueOnce({
      id: 'cfg_p0_tbw01',
      config_key: 'temp_booking_window_days',
      value_json: { minDays: 1, maxDays: 7 },
      description: 'Booking window',
      is_editable: true,
      is_locked_immutable: false,
      updated_by: null,
      created_at: '2026-11-24T00:00:00Z',
      updated_at: '2026-11-24T00:00:00Z',
      deleted_at: null,
    });

    const found = await mapper.findByKey('temp_booking_window_days');
    expect(found?.configKey).toBe('temp_booking_window_days');
    expect(found?.valueJson).toEqual({ minDays: 1, maxDays: 7 });

    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain('FROM dream.system_configs');
    expect(sql).toContain('config_key = $1 AND deleted_at IS NULL');
    expect(sql).toContain('LIMIT 1');
    expect(params).toEqual(['temp_booking_window_days']);

    mockDb.getOne.mockResolvedValueOnce(null);
    const missing = await mapper.findByKey('non_existent_key');
    expect(missing).toBeNull();
  });

  it('upsertConfig should generate 12-char id when omitted and guard against overwriting is_locked_immutable rows', async () => {
    mockDb.getOne.mockResolvedValueOnce({
      id: 'cfg123456789',
      config_key: 'parent_leave_cutoff_hours',
      value_json: 12,
      description: 'Updated leave cutoff',
      is_editable: true,
      is_locked_immutable: false,
      updated_by: 'adm000000001',
      created_at: '2026-11-24T00:00:00Z',
      updated_at: '2026-11-25T00:00:00Z',
      deleted_at: null,
    });

    const result = await mapper.upsertConfig({
      configKey: 'parent_leave_cutoff_hours',
      valueJson: 12,
      description: 'Updated leave cutoff',
      isEditable: true,
      updatedBy: 'adm000000001',
    });

    expect(result.configKey).toBe('parent_leave_cutoff_hours');
    expect(result.valueJson).toBe(12);

    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain('INSERT INTO dream.system_configs');
    expect(sql).toContain('ON CONFLICT (config_key) WHERE deleted_at IS NULL DO UPDATE SET');
    expect(sql).toContain('WHERE dream.system_configs.is_locked_immutable = FALSE');
    expect(typeof params?.[0]).toBe('string');
    expect((params?.[0] as string).length).toBe(12);
    expect(params?.[1]).toBe('parent_leave_cutoff_hours');
    expect(params?.[2]).toBe('12');
    expect(params?.[6]).toBe('adm000000001');
  });

  it('upsertConfig should preserve explicit id and throw when locked immutable row rejects update', async () => {
    const { client, queryMock } = createMockClient();
    queryMock.mockResolvedValueOnce({ rows: [] });

    await expect(
      mapper.upsertConfig(
        {
          id: 'cfg_anchor01',
          configKey: 'global_4week_anchor_monday',
          valueJson: '2026-02-02',
        },
        client
      )
    ).rejects.toThrow("Failed to upsert system config 'global_4week_anchor_monday'");

    const [sql, params] = queryMock.mock.calls[0];
    expect(sql).toContain('WHERE dream.system_configs.is_locked_immutable = FALSE');
    expect(params[0]).toBe('cfg_anchor01');
    expect(params[2]).toBe('"2026-02-02"');
    expect(mockDb.getOne).not.toHaveBeenCalled();
  });

  it('upsertConfig should reject undefined valueJson', async () => {
    await expect(
      mapper.upsertConfig({
        configKey: 'parent_leave_cutoff_hours',
        valueJson: undefined,
      })
    ).rejects.toThrow('System config valueJson cannot be undefined');
  });

  it('updateMutableValue should enforce is_editable = TRUE and is_locked_immutable = FALSE filters', async () => {
    mockDb.getOne.mockResolvedValueOnce({
      id: 'cfg_p0_prc01',
      config_key: 'parent_reschedule_cutoff_hours',
      value_json: 6,
      description: 'Reschedule cutoff',
      is_editable: true,
      is_locked_immutable: false,
      updated_by: 'adm000000001',
      created_at: '2026-11-24T00:00:00Z',
      updated_at: '2026-11-26T00:00:00Z',
      deleted_at: null,
    });

    const updated = await mapper.updateMutableValue(
      'parent_reschedule_cutoff_hours',
      6,
      'adm000000001'
    );

    expect(updated).not.toBeNull();
    expect(updated?.valueJson).toBe(6);
    expect(updated?.updatedBy).toBe('adm000000001');

    const [sql, params] = mockDb.getOne.mock.calls[0];
    expect(sql).toContain('UPDATE dream.system_configs');
    expect(sql).toContain('deleted_at IS NULL');
    expect(sql).toContain('is_editable = TRUE');
    expect(sql).toContain('is_locked_immutable = FALSE');
    expect(params).toEqual(['parent_reschedule_cutoff_hours', '6', 'adm000000001']);
  });

  it('updateMutableValue should return null when target row is immutable or non-editable and forward PoolClient', async () => {
    const { client, queryMock } = createMockClient();
    queryMock.mockResolvedValueOnce({ rows: [] });

    const result = await mapper.updateMutableValue(
      'global_4week_anchor_monday',
      '2026-02-02',
      'adm000000001',
      client
    );

    expect(result).toBeNull();
    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(mockDb.getOne).not.toHaveBeenCalled();

    await expect(
      mapper.updateMutableValue('parent_leave_cutoff_hours', undefined, 'adm000000001')
    ).rejects.toThrow('System config valueJson cannot be undefined');
  });
});
