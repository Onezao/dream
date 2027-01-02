/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient, QueryResultRow } from 'pg';
import { generateShortUuid, DatabaseService } from '@topeetop/shared-core';
import { BaseMapper } from './BaseMapper.js';
import {
  TeacherProfileRow,
  TeacherProfileRecord,
  TeacherProfileWithDetailsRow,
  TeacherProfileWithDetailsRecord,
  CreateTeacherProfileDbInput,
  UpdateTeacherProfileDbInput,
  mapRowToTeacherProfileRecord,
  mapRowToTeacherProfileWithDetailsRecord,
} from '../types/teacherProfile.types.js';

export interface PublicTeacherFilters {
  priceTierId?: string;
}

export interface TeacherProfileMinimal {
  id: string;
  accountId: string;
  displayName: string;
  status: string;
}

interface TeacherProfileMinimalRow extends QueryResultRow {
  id: string;
  account_id: string;
  display_name: string;
  status: string;
}

interface TeacherDisplayNameRow extends QueryResultRow {
  id: string;
  display_name: string;
}

export class TeacherProfileMapper extends BaseMapper<TeacherProfileRow> {
  protected readonly tableName = 'teacher_profiles';

  constructor(db?: DatabaseService) {
    super(db);
  }

  /**
   * Creates a teacher profile record.
   */
  async create(
    data: CreateTeacherProfileDbInput,
    client?: PoolClient
  ): Promise<TeacherProfileRecord> {
    const id = data.id || generateShortUuid();
    const accountId = data.accountId;
    const status = data.status ?? 'ACTIVE';
    const monitorProfileId = data.monitorProfileId;
    const nationalityTimezone = data.nationalityTimezone ?? '';
    const currentPriceTierId = data.currentPriceTierId ?? null;
    const photoKey = data.photoKey ?? null;
    const avatarCropKey = data.avatarCropKey ?? null;
    const avatarCropSourceKey = data.avatarCropSourceKey ?? null;
    const galleryPhotosJson = JSON.stringify(data.galleryPhotos ?? []);
    const videoKey = data.videoKey ?? null;
    const classinQrKey = data.classinQrKey ?? null;

    const sql = `
      INSERT INTO ${this.fullTableName} (
        id,
        account_id,
        status,
        display_name,
        monitor_profile_id,
        nationality_timezone,
        current_price_tier_id,
        intro_zh,
        intro_en,
        photo_key,
        avatar_crop_key,
        avatar_crop_source_key,
        gallery_photos,
        video_key,
        classin_qr_key,
        created_at,
        updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, NOW(), NOW()
      )
      RETURNING *;
    `;

    const params: unknown[] = [
      id,
      accountId,
      status,
      data.displayName,
      monitorProfileId,
      nationalityTimezone,
      currentPriceTierId,
      data.introZh,
      data.introEn,
      photoKey,
      avatarCropKey,
      avatarCropSourceKey,
      galleryPhotosJson,
      videoKey,
      classinQrKey,
    ];

    const row = await this.executeQuerySingle<TeacherProfileRow>(sql, params, client);
    if (!row) {
      throw new Error('Failed to create teacher profile record: no row returned');
    }

    return mapRowToTeacherProfileRecord(row);
  }

  /**
   * Finds a non-deleted teacher profile by ID.
   */
  async findById(id: string, client?: PoolClient): Promise<TeacherProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<TeacherProfileRow>(sql, [id], client);
    return row ? mapRowToTeacherProfileRecord(row) : null;
  }

  /**
   * Finds a non-deleted teacher profile by ID with monitor and price tier details (all statuses, including ON_LEAVE).
   */
  async findByIdWithDetails(
    id: string,
    client?: PoolClient
  ): Promise<TeacherProfileWithDetailsRecord | null> {
    const sql = `
      SELECT
        tp.*,
        mp.display_name AS monitor_display_name,
        pt.points AS price_tier_points,
        pt.icon AS price_tier_icon,
        pt.label_zh AS price_tier_label_zh,
        pt.label_en AS price_tier_label_en
      FROM ${this.fullTableName} tp
      LEFT JOIN dream.monitor_profiles mp ON tp.monitor_profile_id = mp.id AND mp.deleted_at IS NULL
      LEFT JOIN dream.price_tiers pt ON tp.current_price_tier_id = pt.id AND pt.deleted_at IS NULL
      WHERE tp.id = $1 AND tp.deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<TeacherProfileWithDetailsRow>(sql, [id], client);
    return row ? mapRowToTeacherProfileWithDetailsRecord(row) : null;
  }

  /**
   * Finds a non-deleted teacher profile by ID with row-level lock (FOR UPDATE).
   */
  async findByIdForUpdate(id: string, client: PoolClient): Promise<TeacherProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = $1 AND deleted_at IS NULL
      FOR UPDATE;
    `;

    const row = await this.executeQuerySingle<TeacherProfileRow>(sql, [id], client);
    return row ? mapRowToTeacherProfileRecord(row) : null;
  }

  /**
   * Batch-loads non-deleted teacher profiles by IDs.
   */
  async findByIds(
    ids: string[],
    client?: PoolClient
  ): Promise<Map<string, TeacherProfileRecord>> {
    const result = new Map<string, TeacherProfileRecord>();
    if (ids.length === 0) {
      return result;
    }

    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
        AND deleted_at IS NULL;
    `;
    const rows = await this.executeQuery<TeacherProfileRow>(sql, [ids], client);
    for (const row of rows) {
      const record = mapRowToTeacherProfileRecord(row);
      result.set(record.id, record);
    }
    return result;
  }

  /**
   * Batch-resolves non-deleted teacher display names by profile ID.
   */
  async findDisplayNamesByIds(
    ids: string[],
    client?: PoolClient
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (ids.length === 0) {
      return map;
    }
    const sql = `
      SELECT id, display_name
      FROM ${this.fullTableName}
      WHERE id = ANY($1::text[])
        AND deleted_at IS NULL;
    `;
    const rows = await this.executeQuery<TeacherDisplayNameRow>(sql, [ids], client);
    for (const row of rows) {
      map.set(row.id, row.display_name);
    }
    return map;
  }

  /**
   * Finds a non-deleted teacher profile by account ID.
   */
  async findByAccountId(
    accountId: string,
    client?: PoolClient
  ): Promise<TeacherProfileRecord | null> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE account_id = $1 AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<TeacherProfileRow>(sql, [accountId], client);
    return row ? mapRowToTeacherProfileRecord(row) : null;
  }

  /**
   * Lists minimal summaries for all bound teachers in INACTIVE / ACTIVE / ON_LEAVE / RESIGNING status.
   */
  async findAllActiveMinimal(client?: PoolClient): Promise<TeacherProfileMinimal[]> {
    const sql = `
      SELECT id, account_id, display_name, status
      FROM ${this.fullTableName}
      WHERE account_id IS NOT NULL
        AND status IN ('INACTIVE', 'ACTIVE', 'ON_LEAVE', 'RESIGNING')
        AND deleted_at IS NULL
      ORDER BY created_at ASC;
    `;

    const rows = await this.executeQuery<TeacherProfileMinimalRow>(sql, [], client);
    return rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      displayName: row.display_name,
      status: row.status,
    }));
  }

  /**
   * Checks whether an account has an INACTIVE / ACTIVE / ON_LEAVE / RESIGNING teacher profile blocking deactivation.
   */
  async hasBlockingByAccountId(accountId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE account_id = $1
        AND status IN ('INACTIVE', 'ACTIVE', 'ON_LEAVE', 'RESIGNING')
        AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [accountId], client);
    return Boolean(row);
  }

  /**
   * Checks whether any non-deleted INACTIVE / ACTIVE / ON_LEAVE / RESIGNING teacher currently uses the price tier.
   * RESIGNED and soft-deleted rows are excluded because they no longer block tier removal.
   */
  async existsByCurrentPriceTier(tierId: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      SELECT 1
      FROM ${this.fullTableName}
      WHERE current_price_tier_id = $1
        AND status IN ('INACTIVE', 'ACTIVE', 'ON_LEAVE', 'RESIGNING')
        AND deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<QueryResultRow>(sql, [tierId], client);
    return Boolean(row);
  }

  /**
   * Lists non-deleted teacher profiles assigned to a given monitor.
   */
  async findByMonitorProfileId(
    monitorProfileId: string,
    client?: PoolClient
  ): Promise<TeacherProfileRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE monitor_profile_id = $1 AND deleted_at IS NULL
      ORDER BY created_at ASC;
    `;

    const rows = await this.executeQuery<TeacherProfileRow>(sql, [monitorProfileId], client);
    return rows.map(mapRowToTeacherProfileRecord);
  }

  /**
   * Updates teacher profile fields (Admin / internal service).
   */
  async update(
    id: string,
    data: UpdateTeacherProfileDbInput,
    client?: PoolClient
  ): Promise<TeacherProfileRecord | null> {
    const setClauses: string[] = [];
    const params: unknown[] = [id];
    let paramIndex = 2;

    if (data.accountId !== undefined) {
      setClauses.push(`account_id = $${paramIndex++}`);
      params.push(data.accountId);
    }
    if (data.status !== undefined) {
      setClauses.push(`status = $${paramIndex++}`);
      params.push(data.status);
    }
    if (data.displayName !== undefined) {
      setClauses.push(`display_name = $${paramIndex++}`);
      params.push(data.displayName);
    }
    if (data.monitorProfileId !== undefined) {
      setClauses.push(`monitor_profile_id = $${paramIndex++}`);
      params.push(data.monitorProfileId);
    }
    if (data.nationalityTimezone !== undefined) {
      setClauses.push(`nationality_timezone = $${paramIndex++}`);
      params.push(data.nationalityTimezone);
    }
    if (data.currentPriceTierId !== undefined) {
      setClauses.push(`current_price_tier_id = $${paramIndex++}`);
      params.push(data.currentPriceTierId);
    }
    if (data.introZh !== undefined) {
      setClauses.push(`intro_zh = $${paramIndex++}`);
      params.push(data.introZh);
    }
    if (data.introEn !== undefined) {
      setClauses.push(`intro_en = $${paramIndex++}`);
      params.push(data.introEn);
    }
    if (data.photoKey !== undefined) {
      setClauses.push(`photo_key = $${paramIndex++}`);
      params.push(data.photoKey);
    }
    if (data.avatarCropKey !== undefined) {
      setClauses.push(`avatar_crop_key = $${paramIndex++}`);
      params.push(data.avatarCropKey);
    }
    if (data.avatarCropSourceKey !== undefined) {
      setClauses.push(`avatar_crop_source_key = $${paramIndex++}`);
      params.push(data.avatarCropSourceKey);
    }
    if (data.galleryPhotos !== undefined) {
      setClauses.push(`gallery_photos = $${paramIndex++}::jsonb`);
      params.push(JSON.stringify(data.galleryPhotos));
    }
    if (data.videoKey !== undefined) {
      setClauses.push(`video_key = $${paramIndex++}`);
      params.push(data.videoKey);
    }
    if (data.classinQrKey !== undefined) {
      setClauses.push(`classin_qr_key = $${paramIndex++}`);
      params.push(data.classinQrKey);
    }
    if (data.resignationDate !== undefined) {
      setClauses.push(`resignation_date = $${paramIndex++}`);
      params.push(data.resignationDate);
    }
    if (data.resignationSetBy !== undefined) {
      setClauses.push(`resignation_set_by = $${paramIndex++}`);
      params.push(data.resignationSetBy);
    }
    if (data.resignationSetAt !== undefined) {
      setClauses.push(`resignation_set_at = $${paramIndex++}`);
      params.push(data.resignationSetAt);
    }
    if (data.resignedAt !== undefined) {
      setClauses.push(`resigned_at = $${paramIndex++}`);
      params.push(data.resignedAt);
    }
    if (data.reactivatedAt !== undefined) {
      setClauses.push(`reactivated_at = $${paramIndex++}`);
      params.push(data.reactivatedAt);
    }
    if (data.reactivateCount !== undefined) {
      setClauses.push(`reactivate_count = $${paramIndex++}`);
      params.push(data.reactivateCount);
    }

    if (setClauses.length === 0) {
      return this.findById(id, client);
    }

    setClauses.push('updated_at = NOW()');

    const sql = `
      UPDATE ${this.fullTableName}
      SET ${setClauses.join(', ')}
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<TeacherProfileRow>(sql, params, client);
    return row ? mapRowToTeacherProfileRecord(row) : null;
  }

  /**
   * Monitor-scoped update with IDOR guard (requires matching both id and monitorProfileId).
   */
  async updateByMonitor(
    id: string,
    monitorProfileId: string,
    data: UpdateTeacherProfileDbInput,
    client?: PoolClient
  ): Promise<TeacherProfileRecord | null> {
    const setClauses: string[] = [];
    const params: unknown[] = [id, monitorProfileId];
    let paramIndex = 3;

    if (data.accountId !== undefined) {
      setClauses.push(`account_id = $${paramIndex++}`);
      params.push(data.accountId);
    }
    if (data.displayName !== undefined) {
      setClauses.push(`display_name = $${paramIndex++}`);
      params.push(data.displayName);
    }
    if (data.nationalityTimezone !== undefined) {
      setClauses.push(`nationality_timezone = $${paramIndex++}`);
      params.push(data.nationalityTimezone);
    }
    if (data.introZh !== undefined) {
      setClauses.push(`intro_zh = $${paramIndex++}`);
      params.push(data.introZh);
    }
    if (data.introEn !== undefined) {
      setClauses.push(`intro_en = $${paramIndex++}`);
      params.push(data.introEn);
    }
    if (data.photoKey !== undefined) {
      setClauses.push(`photo_key = $${paramIndex++}`);
      params.push(data.photoKey);
    }
    if (data.avatarCropKey !== undefined) {
      setClauses.push(`avatar_crop_key = $${paramIndex++}`);
      params.push(data.avatarCropKey);
    }
    if (data.avatarCropSourceKey !== undefined) {
      setClauses.push(`avatar_crop_source_key = $${paramIndex++}`);
      params.push(data.avatarCropSourceKey);
    }
    if (data.galleryPhotos !== undefined) {
      setClauses.push(`gallery_photos = $${paramIndex++}::jsonb`);
      params.push(JSON.stringify(data.galleryPhotos));
    }
    if (data.videoKey !== undefined) {
      setClauses.push(`video_key = $${paramIndex++}`);
      params.push(data.videoKey);
    }
    if (data.classinQrKey !== undefined) {
      setClauses.push(`classin_qr_key = $${paramIndex++}`);
      params.push(data.classinQrKey);
    }

    if (setClauses.length === 0) {
      const sqlNoop = `
        SELECT *
        FROM ${this.fullTableName}
        WHERE id = $1 AND monitor_profile_id = $2 AND deleted_at IS NULL
        LIMIT 1;
      `;
      const row = await this.executeQuerySingle<TeacherProfileRow>(
        sqlNoop,
        [id, monitorProfileId],
        client
      );
      return row ? mapRowToTeacherProfileRecord(row) : null;
    }

    setClauses.push('updated_at = NOW()');

    const sql = `
      UPDATE ${this.fullTableName}
      SET ${setClauses.join(', ')}
      WHERE id = $1 AND monitor_profile_id = $2 AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<TeacherProfileRow>(sql, params, client);
    return row ? mapRowToTeacherProfileRecord(row) : null;
  }

  /**
   * Atomically transitions a teacher profile from INACTIVE to ACTIVE.
   */
  async activateFromInactive(
    id: string,
    client?: PoolClient
  ): Promise<TeacherProfileRecord | null> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET status = 'ACTIVE', updated_at = NOW()
      WHERE id = $1 AND status = 'INACTIVE' AND deleted_at IS NULL
      RETURNING *;
    `;

    const row = await this.executeQuerySingle<TeacherProfileRow>(sql, [id], client);
    return row ? mapRowToTeacherProfileRecord(row) : null;
  }

  /**
   * Soft-deletes a teacher profile only while it is still INACTIVE.
   */
  async softDeleteInactive(id: string, client?: PoolClient): Promise<boolean> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND status = 'INACTIVE' AND deleted_at IS NULL
      RETURNING id;
    `;

    const rows = await this.executeQuery(sql, [id], client);
    return rows.length > 0;
  }

  /**
   * Monitor-scoped soft delete with IDOR guard.
   */
  async softDeleteByMonitor(
    id: string,
    monitorProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND monitor_profile_id = $2 AND deleted_at IS NULL
      RETURNING id;
    `;

    const rows = await this.executeQuery(sql, [id, monitorProfileId], client);
    return rows.length > 0;
  }

  /**
   * Lists public-facing teacher cards (ACTIVE teachers plus RESIGNING teachers whose effective
   * resignation date has not arrived in UTC+8 yet). Never returns RESIGNED or deleted records.
   */
  async findPublicList(
    todayUtc8: string,
    filters?: PublicTeacherFilters,
    client?: PoolClient
  ): Promise<TeacherProfileWithDetailsRecord[]> {
    const conditions: string[] = [
      "tp.status IN ('ACTIVE', 'RESIGNING')",
      'tp.deleted_at IS NULL',
    ];
    const params: unknown[] = [];
    let paramIndex = 1;

    conditions.push(
      `NOT (tp.status = 'RESIGNING' AND tp.resignation_date IS NOT NULL AND tp.resignation_date <= $${paramIndex++}::date)`
    );
    params.push(todayUtc8);

    if (filters?.priceTierId) {
      conditions.push(`tp.current_price_tier_id = $${paramIndex++}`);
      params.push(filters.priceTierId);
    }

    const sql = `
      SELECT
        tp.*,
        mp.display_name AS monitor_display_name,
        pt.points AS price_tier_points,
        pt.icon AS price_tier_icon,
        pt.label_zh AS price_tier_label_zh,
        pt.label_en AS price_tier_label_en
      FROM ${this.fullTableName} tp
      LEFT JOIN dream.monitor_profiles mp ON tp.monitor_profile_id = mp.id AND mp.deleted_at IS NULL
      LEFT JOIN dream.price_tiers pt ON tp.current_price_tier_id = pt.id AND pt.deleted_at IS NULL
      WHERE ${conditions.join(' AND ')}
      ORDER BY tp.created_at ASC;
    `;

    const rows = await this.executeQuery<TeacherProfileWithDetailsRow>(sql, params, client);
    return rows
      .map(mapRowToTeacherProfileWithDetailsRecord)
      .filter(
        (record) =>
          !(
            record.status === 'RESIGNING' &&
            record.resignationDate !== null &&
            record.resignationDate <= todayUtc8
          )
      );
  }

  /**
   * Finds a public-facing teacher detail record (only ACTIVE or RESIGNING).
   */
  async findPublicById(
    id: string,
    client?: PoolClient
  ): Promise<TeacherProfileWithDetailsRecord | null> {
    const sql = `
      SELECT
        tp.*,
        mp.display_name AS monitor_display_name,
        pt.points AS price_tier_points,
        pt.icon AS price_tier_icon,
        pt.label_zh AS price_tier_label_zh,
        pt.label_en AS price_tier_label_en
      FROM ${this.fullTableName} tp
      LEFT JOIN dream.monitor_profiles mp ON tp.monitor_profile_id = mp.id AND mp.deleted_at IS NULL
      LEFT JOIN dream.price_tiers pt ON tp.current_price_tier_id = pt.id AND pt.deleted_at IS NULL
      WHERE tp.id = $1
        AND tp.status IN ('ACTIVE', 'RESIGNING')
        AND tp.deleted_at IS NULL
      LIMIT 1;
    `;

    const row = await this.executeQuerySingle<TeacherProfileWithDetailsRow>(sql, [id], client);
    return row ? mapRowToTeacherProfileWithDetailsRecord(row) : null;
  }

  /**
   * Lists all non-deleted teachers with monitor and price tier details (Admin view).
   */
  async findAllWithDetails(client?: PoolClient): Promise<TeacherProfileWithDetailsRecord[]> {
    const sql = `
      SELECT
        tp.*,
        mp.display_name AS monitor_display_name,
        pt.points AS price_tier_points,
        pt.icon AS price_tier_icon,
        pt.label_zh AS price_tier_label_zh,
        pt.label_en AS price_tier_label_en
      FROM ${this.fullTableName} tp
      LEFT JOIN dream.monitor_profiles mp ON tp.monitor_profile_id = mp.id AND mp.deleted_at IS NULL
      LEFT JOIN dream.price_tiers pt ON tp.current_price_tier_id = pt.id AND pt.deleted_at IS NULL
      WHERE tp.deleted_at IS NULL
      ORDER BY tp.created_at DESC;
    `;

    const rows = await this.executeQuery<TeacherProfileWithDetailsRow>(sql, [], client);
    return rows.map(mapRowToTeacherProfileWithDetailsRecord);
  }

  /**
   * Finds RESIGNING teachers whose resignation_date is on or before todayUtc8Date (YYYY-MM-DD).
   */
  async findResigningDueByDate(
    todayUtc8Date: string,
    client?: PoolClient
  ): Promise<TeacherProfileRecord[]> {
    const sql = `
      SELECT *
      FROM ${this.fullTableName}
      WHERE status = 'RESIGNING'
        AND resignation_date IS NOT NULL
        AND resignation_date <= $1::date
        AND deleted_at IS NULL
      ORDER BY resignation_date ASC, created_at ASC;
    `;

    const rows = await this.executeQuery<TeacherProfileRow>(sql, [todayUtc8Date], client);
    return rows.map(mapRowToTeacherProfileRecord);
  }

  /**
   * Batch-reassigns all non-deleted teachers from one monitor to another active monitor.
   */
  async reassignTeachersToMonitor(
    fromMonitorId: string,
    toMonitorId: string,
    client?: PoolClient
  ): Promise<TeacherProfileRecord[]> {
    const sql = `
      UPDATE ${this.fullTableName}
      SET monitor_profile_id = $2, updated_at = NOW()
      WHERE monitor_profile_id = $1 AND deleted_at IS NULL
      RETURNING *;
    `;

    const rows = await this.executeQuery<TeacherProfileRow>(
      sql,
      [fromMonitorId, toMonitorId],
      client
    );
    return rows.map(mapRowToTeacherProfileRecord);
  }
}
