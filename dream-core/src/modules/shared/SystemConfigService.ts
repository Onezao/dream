/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { SystemConfigMapper, SystemConfigRecord } from '../../db/SystemConfigMapper.js';
import { CycleAnchorCalculator } from './CycleAnchorCalculator.js';
import { MinuteBucketCache } from './MinuteBucketCache.js';
import { P0MutableConfigKey, P0_MUTABLE_CONFIG_SCHEMAS } from './config.types.js';

export interface SystemConfigServiceDeps {
  db?: DatabaseService;
  systemConfigMapper?: SystemConfigMapper;
  auditLogMapper?: AuditLogMapper;
  now?: () => number;
}

const AUTO_RENEWAL_URGENT_REMIND_HOURS_KEY = 'auto_renewal_urgent_remind_hours';
const AUTO_RENEWAL_URGENT_REMIND_HOURS_DEFAULT = 48;
const AUTO_RENEWAL_URGENT_REMIND_HOURS_MIN = 24;
const AUTO_RENEWAL_URGENT_REMIND_HOURS_MAX = 72;
export const TRIAL_ORDER_MAX_LESSONS_KEY = 'trial_order_max_lessons';
export const TRIAL_ORDER_MAX_LESSONS_DEFAULT = 50;
const TRIAL_ORDER_MAX_LESSONS_MIN = 1;
const TRIAL_ORDER_MAX_LESSONS_MAX = 100;
const GLOBAL_4WEEK_ANCHOR_MONDAY_KEY = 'global_4week_anchor_monday';
const CORPORATE_COLLECTION_ACCOUNT_KEY = 'corporate_collection_account';

export interface CorporateBankInfoValue {
  accountName: string;
  bankName: string;
  accountNumber: string;
  remark: string | null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isP0MutableConfigKey(key: string): key is P0MutableConfigKey {
  return Object.prototype.hasOwnProperty.call(P0_MUTABLE_CONFIG_SCHEMAS, key);
}

/**
 * Operational system configuration service backed by a minute-bucket cache,
 * strict Zod P0 validation, immutable lock protection, and transactional audit logging.
 */
export class SystemConfigService {
  private readonly db?: DatabaseService;
  private readonly systemConfigMapper: SystemConfigMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly cache: MinuteBucketCache<Map<string, SystemConfigRecord>>;

  constructor(deps: SystemConfigServiceDeps = {}) {
    this.db = deps.db;
    this.systemConfigMapper = deps.systemConfigMapper ?? new SystemConfigMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.cache = new MinuteBucketCache<Map<string, SystemConfigRecord>>(async () => {
      const records = await this.systemConfigMapper.findAllActive();
      const map = new Map<string, SystemConfigRecord>();
      for (const record of records) {
        map.set(record.configKey, record);
      }
      return map;
    }, deps.now);
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Clears the cached configuration map.
   */
  invalidateCache(): void {
    this.cache.invalidate();
  }

  /**
   * Lists all active system configuration records (cached at minute boundaries).
   */
  async listConfigs(): Promise<SystemConfigRecord[]> {
    const configMap = await this.cache.get();
    return Array.from(configMap.values());
  }

  /**
   * Retrieves the parsed `valueJson` for a specific active configuration key.
   */
  async getConfigValue<T = unknown>(key: string): Promise<T> {
    const configMap = await this.cache.get();
    const record = configMap.get(key);
    if (!record) {
      throw new ApiError(`System config '${key}' not found`, 404, 'CONFIG_NOT_FOUND');
    }
    return record.valueJson as T;
  }

  /**
   * Reads the auto-renewal urgent reminder lead hours (integer, 24-72) from the
   * cached config map. Falls back to the default 48 only when the key is missing
   * (CONFIG_NOT_FOUND) or the stored value is malformed/non-integer/out of range;
   * any other infrastructure error propagates.
   */
  async getAutoRenewalUrgentRemindHours(): Promise<number> {
    let raw: unknown;
    try {
      raw = await this.getConfigValue(AUTO_RENEWAL_URGENT_REMIND_HOURS_KEY);
    } catch (error) {
      if (error instanceof ApiError && error.errorCode === 'CONFIG_NOT_FOUND') {
        return AUTO_RENEWAL_URGENT_REMIND_HOURS_DEFAULT;
      }
      throw error;
    }

    const value = typeof raw === 'number' ? raw : Number(raw);
    if (
      !Number.isInteger(value) ||
      value < AUTO_RENEWAL_URGENT_REMIND_HOURS_MIN ||
      value > AUTO_RENEWAL_URGENT_REMIND_HOURS_MAX
    ) {
      return AUTO_RENEWAL_URGENT_REMIND_HOURS_DEFAULT;
    }
    return value;
  }

  /**
   * Reads the single-order max lessons limit for UNBOUND trial students (integer, 1-100)
   * from the cached config map. Falls back to the default 50 only when the key is missing
   * (CONFIG_NOT_FOUND) or the stored value is malformed/non-integer/out of range;
   * any other infrastructure error propagates.
   */
  async getTrialOrderMaxLessons(): Promise<number> {
    let raw: unknown;
    try {
      raw = await this.getConfigValue(TRIAL_ORDER_MAX_LESSONS_KEY);
    } catch (error) {
      if (error instanceof ApiError && error.errorCode === 'CONFIG_NOT_FOUND') {
        return TRIAL_ORDER_MAX_LESSONS_DEFAULT;
      }
      throw error;
    }

    const value =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
          ? Number(raw)
          : NaN;
    if (
      !Number.isInteger(value) ||
      value < TRIAL_ORDER_MAX_LESSONS_MIN ||
      value > TRIAL_ORDER_MAX_LESSONS_MAX
    ) {
      return TRIAL_ORDER_MAX_LESSONS_DEFAULT;
    }
    return value;
  }

  /**
   * Reads the optional corporate collection account from the minute-bucket cache.
   * Returns null (never throws) when the key is missing or the stored JSON is malformed,
   * so unconfigured environments simply hide the bank info card.
   */
  async getCorporateBankInfo(): Promise<CorporateBankInfoValue | null> {
    let raw: unknown;
    try {
      raw = await this.getConfigValue<unknown>(CORPORATE_COLLECTION_ACCOUNT_KEY);
    } catch (error) {
      if (error instanceof ApiError && error.errorCode === 'CONFIG_NOT_FOUND') {
        return null;
      }
      throw error;
    }

    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const record = raw as Record<string, unknown>;
    const accountName = nonEmptyString(record.accountName);
    const bankName = nonEmptyString(record.bankName);
    const accountNumber = nonEmptyString(record.accountNumber);
    if (!accountName || !bankName || !accountNumber) {
      return null;
    }
    return {
      accountName,
      bankName,
      accountNumber,
      remark: nonEmptyString(record.remark),
    };
  }

  /**
   * Reads the immutable global 4-week cycle anchor Monday (YYYY-MM-DD, UTC+8).
   * A missing key surfaces CONFIG_NOT_FOUND; a malformed/non-Monday value surfaces
   * INVALID_CONFIG_VALUE.
   */
  async getGlobalCycleAnchorMonday(): Promise<string> {
    const raw = await this.getConfigValue<unknown>(GLOBAL_4WEEK_ANCHOR_MONDAY_KEY);
    if (typeof raw !== 'string' || raw.trim() === '') {
      throw new ApiError(
        `System config '${GLOBAL_4WEEK_ANCHOR_MONDAY_KEY}' must be a YYYY-MM-DD Monday string`,
        400,
        'INVALID_CONFIG_VALUE'
      );
    }

    const anchor = raw.trim();
    try {
      CycleAnchorCalculator.validateAnchorDate(anchor);
    } catch {
      throw new ApiError(
        `System config '${GLOBAL_4WEEK_ANCHOR_MONDAY_KEY}' must be a YYYY-MM-DD Monday string`,
        400,
        'INVALID_CONFIG_VALUE'
      );
    }
    return anchor;
  }

  /**
   * Validates and updates a mutable P0 system configuration inside a transaction,
   * appends an audit log entry, and invalidates the minute-bucket cache.
   */
  async updateMutableConfig(
    key: string,
    value: unknown,
    reason: string | undefined,
    actorAccountId: string,
    traceId?: string
  ): Promise<SystemConfigRecord> {
    const existing = await this.systemConfigMapper.findByKey(key);
    if (!existing) {
      throw new ApiError(`System config '${key}' not found`, 404, 'CONFIG_NOT_FOUND');
    }

    if (existing.isLockedImmutable || !existing.isEditable) {
      throw new ApiError(`System config '${key}' is immutable`, 403, 'CONFIG_IMMUTABLE');
    }

    if (!isP0MutableConfigKey(key)) {
      throw new ApiError(
        `System config '${key}' is not in the mutable P0 schema registry`,
        400,
        'CONFIG_KEY_NOT_SUPPORTED'
      );
    }

    const schema = P0_MUTABLE_CONFIG_SCHEMAS[key];
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const validatedValue = parsed.data;
    const trimmedReason = reason?.trim();

    const updated = await this.runTx(async (client) => {
      const nextRecord = await this.systemConfigMapper.updateMutableValue(
        key,
        validatedValue,
        actorAccountId,
        client
      );
      if (!nextRecord) {
        throw new ApiError(`System config '${key}' is immutable`, 403, 'CONFIG_IMMUTABLE');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M0A',
          action: 'SYSTEM_CONFIG_UPDATED',
          targetType: 'system_config',
          targetId: nextRecord.id,
          beforeState: {
            configKey: key,
            valueJson: existing.valueJson,
          },
          afterState: {
            configKey: key,
            valueJson: nextRecord.valueJson,
            ...(trimmedReason ? { reason: trimmedReason } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return nextRecord;
    });

    this.cache.invalidate();
    return updated;
  }
}
