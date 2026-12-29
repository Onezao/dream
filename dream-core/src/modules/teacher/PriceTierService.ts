/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { PriceTierMapper, PriceTierRecord } from '../../db/PriceTierMapper.js';
import {
  CreatePriceTierSchema,
  FailClosedPriceTierUsageCheckStub,
  PriceTierUsageCheckPort,
  UpdatePriceTierStatusSchema,
} from './teacher.types.js';

export interface PriceTierServiceDeps {
  db?: DatabaseService;
  priceTierMapper?: PriceTierMapper;
  auditLogMapper?: AuditLogMapper;
  priceTierUsageCheckPort?: PriceTierUsageCheckPort;
  now?: () => number;
}

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const EXTENDED_PICTOGRAPHIC_REGEX = /\p{Extended_Pictographic}/u;
const KEYCAP_FORBIDDEN_REGEX = /[0-9#*]/;
const VARIATION_SELECTOR_REGEX = /\uFE0F/g;

/**
 * Strips variation selector U+FE0F so visually identical emoji variants collide on uniqueness checks.
 */
export function normalizePriceTierIcon(icon: string): string {
  return icon.trim().replace(VARIATION_SELECTOR_REGEX, '');
}

/**
 * Validates that a price tier icon is exactly one non-numeric emoji grapheme.
 */
export function validateAndNormalizePriceTierIcon(rawIcon: string): {
  icon: string;
  normalizedIcon: string;
} {
  const trimmed = rawIcon.trim();
  const segments = Array.from(GRAPHEME_SEGMENTER.segment(trimmed));
  if (
    segments.length !== 1 ||
    !EXTENDED_PICTOGRAPHIC_REGEX.test(trimmed) ||
    KEYCAP_FORBIDDEN_REGEX.test(trimmed)
  ) {
    throw new ApiError(
      'Price tier icon must be a single non-numeric emoji',
      400,
      'INVALID_PRICE_TIER_ICON'
    );
  }
  return {
    icon: trimmed,
    normalizedIcon: normalizePriceTierIcon(trimmed),
  };
}

/**
 * Domain service managing teacher price tiers, uniqueness, active-tier protection,
 * fail-closed deletion, and serverless-safe minute-bucket catalog caching.
 */
export class PriceTierService {
  private readonly db?: DatabaseService;
  private readonly priceTierMapper: PriceTierMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly priceTierUsageCheckPort: PriceTierUsageCheckPort;
  private readonly now: () => number;

  private catalogCache: { bucket: number; data: PriceTierRecord[] } | null = null;
  private catalogInflight: { bucket: number; epoch: number; promise: Promise<PriceTierRecord[]> } | null = null;
  private catalogEpoch = 0;

  constructor(deps: PriceTierServiceDeps = {}) {
    this.db = deps.db;
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.priceTierUsageCheckPort =
      deps.priceTierUsageCheckPort ?? new FailClosedPriceTierUsageCheckStub();
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Invalidates the in-memory minute-bucket catalog cache for this instance.
   */
  invalidateCatalogCache(): void {
    this.catalogEpoch += 1;
    this.catalogCache = null;
    this.catalogInflight = null;
  }

  /**
   * Lists all non-deleted price tiers directly from DB ordered by points ascending (never cached).
   */
  async listAll(): Promise<PriceTierRecord[]> {
    return this.priceTierMapper.listAll();
  }

  /**
   * Lists all non-deleted price tiers ordered by points ascending via serverless-safe
   * minute-bucket memory cache with single-flight deduplication.
   */
  async listCatalog(): Promise<PriceTierRecord[]> {
    const minuteBucket = Math.floor(this.now() / 60_000);
    if (this.catalogCache && this.catalogCache.bucket === minuteBucket) {
      return this.catalogCache.data;
    }
    if (
      this.catalogInflight &&
      this.catalogInflight.bucket === minuteBucket &&
      this.catalogInflight.epoch === this.catalogEpoch
    ) {
      return this.catalogInflight.promise;
    }

    const epochAtStart = this.catalogEpoch;
    const loadPromise = this.priceTierMapper
      .listAll()
      .then((rows) => {
        if (this.catalogEpoch === epochAtStart) {
          this.catalogCache = { bucket: minuteBucket, data: rows };
        }
        return rows;
      })
      .finally(() => {
        if (
          this.catalogInflight &&
          this.catalogInflight.bucket === minuteBucket &&
          this.catalogInflight.epoch === epochAtStart
        ) {
          this.catalogInflight = null;
        }
      });

    this.catalogInflight = { bucket: minuteBucket, epoch: epochAtStart, promise: loadPromise };
    return loadPromise;
  }

  /**
   * Lists all ACTIVE, non-deleted price tiers ordered by points ascending.
   */
  async listActive(): Promise<PriceTierRecord[]> {
    return this.priceTierMapper.listActive();
  }

  /**
   * Creates a new price tier after validating single non-numeric emoji, points uniqueness,
   * and normalized icon uniqueness.
   */
  async createTier(
    actorAccountId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<PriceTierRecord> {
    const parsed = CreatePriceTierSchema.safeParse(rawInput);
    if (!parsed.success) {
      const iconIssue = parsed.error.issues.some((issue) => issue.path[0] === 'icon');
      if (iconIssue && parsed.error.issues.length === 1) {
        throw new ApiError(
          'Price tier icon must be a single non-numeric emoji',
          400,
          'INVALID_PRICE_TIER_ICON'
        );
      }
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const { icon, normalizedIcon } = validateAndNormalizePriceTierIcon(parsed.data.icon);

    const created = await this.runTx(async (client) => {
      const existing = await this.priceTierMapper.listAll(client);
      if (existing.some((tier) => tier.points === parsed.data.points)) {
        throw new ApiError(
          `Price tier with ${parsed.data.points} points already exists`,
          409,
          'PRICE_TIER_POINTS_EXISTS'
        );
      }

      const iconExistsInList = existing.some(
        (tier) => normalizePriceTierIcon(tier.icon ?? '') === normalizedIcon
      );
      const iconExistsInDb =
        typeof this.priceTierMapper.existsByIcon === 'function'
          ? await this.priceTierMapper.existsByIcon(normalizedIcon, client)
          : false;
      if (iconExistsInList || iconExistsInDb) {
        throw new ApiError(
          'Price tier icon is already in use',
          409,
          'PRICE_TIER_ICON_EXISTS'
        );
      }

      let record: PriceTierRecord;
      try {
        record = await this.priceTierMapper.create(
          {
            points: parsed.data.points,
            icon,
            labelZh: parsed.data.labelZh,
            labelEn: parsed.data.labelEn,
            status: 'ACTIVE',
            createdBy: actorAccountId,
          },
          client
        );
      } catch (err: unknown) {
        const pgErr = err as { code?: string; constraint?: string; message?: string };
        if (pgErr?.code === '23505') {
          const hint = `${pgErr.constraint ?? ''} ${pgErr.message ?? ''}`.toLowerCase();
          if (hint.includes('icon')) {
            throw new ApiError(
              'Price tier icon is already in use',
              409,
              'PRICE_TIER_ICON_EXISTS'
            );
          }
          throw new ApiError(
            `Price tier with ${parsed.data.points} points already exists`,
            409,
            'PRICE_TIER_POINTS_EXISTS'
          );
        }
        throw err;
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'PRICE_TIER_CREATED',
          targetType: 'price_tier',
          targetId: record.id,
          beforeState: null,
          afterState: {
            points: record.points,
            icon: record.icon,
            labelZh: record.labelZh,
            labelEn: record.labelEn,
            status: record.status,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return record;
    });

    this.invalidateCatalogCache();
    return created;
  }

  /**
   * Toggles a price tier between ACTIVE and DISABLED while protecting the last active tier.
   */
  async toggleStatus(
    actorAccountId: string,
    tierId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<PriceTierRecord> {
    const parsed = UpdatePriceTierStatusSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const result = await this.runTx(async (client) => {
      const existing = await this.priceTierMapper.findById(tierId, client);
      if (!existing) {
        throw new ApiError('Price tier not found', 404, 'PRICE_TIER_NOT_FOUND');
      }

      if (existing.status === 'ACTIVE' && parsed.data.status === 'DISABLED') {
        const activeCount = await this.priceTierMapper.countActive(client);
        if (activeCount <= 1) {
          throw new ApiError(
            'At least one active price tier must remain',
            409,
            'LAST_ACTIVE_PRICE_TIER_REQUIRED'
          );
        }

        if (!this.priceTierUsageCheckPort.isReady()) {
          throw new ApiError('Price tier usage guard is not ready', 503, 'GUARD_NOT_READY');
        }

        const inUse = await this.priceTierUsageCheckPort.isPriceTierUsed(tierId, client);
        if (inUse) {
          throw new ApiError(
            'Price tier is currently in use and cannot be disabled',
            409,
            'PRICE_TIER_IN_USE'
          );
        }
      }

      if (existing.status === parsed.data.status) {
        return { record: existing, changed: false };
      }

      const updated = await this.priceTierMapper.updateStatus(tierId, parsed.data.status, client);
      if (!updated) {
        throw new ApiError('Price tier not found', 404, 'PRICE_TIER_NOT_FOUND');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'PRICE_TIER_STATUS_UPDATED',
          targetType: 'price_tier',
          targetId: tierId,
          beforeState: { status: existing.status, icon: existing.icon },
          afterState: { status: updated.status, icon: updated.icon },
          traceId: traceId ?? null,
        },
        client
      );

      return { record: updated, changed: true };
    });

    if (result.changed) {
      this.invalidateCatalogCache();
    }
    return result.record;
  }

  /**
   * Soft-deletes an unused price tier. Fail-Closed if the usage guard is not ready.
   */
  async softDeleteUnusedTier(
    actorAccountId: string,
    tierId: string,
    traceId?: string
  ): Promise<void> {
    if (!this.priceTierUsageCheckPort.isReady()) {
      throw new ApiError('Price tier usage guard is not ready', 503, 'GUARD_NOT_READY');
    }

    await this.runTx(async (client) => {
      const existing = await this.priceTierMapper.findById(tierId, client);
      if (!existing) {
        throw new ApiError('Price tier not found', 404, 'PRICE_TIER_NOT_FOUND');
      }

      const inUse = await this.priceTierUsageCheckPort.isPriceTierUsed(tierId, client);
      if (inUse) {
        throw new ApiError(
          'Price tier is currently in use and cannot be deleted',
          409,
          'PRICE_TIER_IN_USE'
        );
      }

      if (existing.status === 'ACTIVE') {
        const activeCount = await this.priceTierMapper.countActive(client);
        if (activeCount <= 1) {
          throw new ApiError(
            'At least one active price tier must remain',
            409,
            'LAST_ACTIVE_PRICE_TIER_REQUIRED'
          );
        }
      }

      const deleted = await this.priceTierMapper.softDelete(tierId, client);
      if (!deleted) {
        throw new ApiError('Price tier not found', 404, 'PRICE_TIER_NOT_FOUND');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'PRICE_TIER_DELETED',
          targetType: 'price_tier',
          targetId: tierId,
          beforeState: {
            points: existing.points,
            icon: existing.icon,
            status: existing.status,
          },
          afterState: { deleted: true },
          traceId: traceId ?? null,
        },
        client
      );
    });

    this.invalidateCatalogCache();
  }
}
