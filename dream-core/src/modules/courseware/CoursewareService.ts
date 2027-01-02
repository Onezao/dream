/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { CoursewareLevelMapper } from '../../db/CoursewareLevelMapper.js';
import { CoursewareMapper } from '../../db/CoursewareMapper.js';
import { LearningProgressMapper } from '../../db/LearningProgressMapper.js';
import type {
  CoursewareLevelRecord,
  CoursewareRecord,
  CoursewareStatus,
} from '../../types/classCourseware.types.js';
import { AuditHelper } from '../shared/AuditHelper.js';
import {
  CoursewareUsagePort,
  CreateCoursewareInput,
  CreateCoursewareLevelInput,
  CreateCoursewareLevelSchema,
  CreateCoursewareSchema,
  FailClosedCoursewareUsageStub,
  ToggleCoursewareStatusSchema,
  UpdateCoursewareInput,
  UpdateCoursewareLevelInput,
  UpdateCoursewareLevelSchema,
  UpdateCoursewareSchema,
} from './courseware.types.js';

export interface CoursewareServiceDeps {
  db?: DatabaseService;
  coursewareMapper?: CoursewareMapper;
  coursewareLevelMapper?: CoursewareLevelMapper;
  learningProgressMapper?: LearningProgressMapper;
  auditLogMapper?: AuditLogMapper;
  coursewareUsagePort?: CoursewareUsagePort;
}

/**
 * L2 domain service managing M1E courseware catalog, levels, status toggles,
 * and fail-closed deletion guards.
 */
export class CoursewareService {
  private readonly db?: DatabaseService;
  private readonly coursewareMapper: CoursewareMapper;
  private readonly coursewareLevelMapper: CoursewareLevelMapper;
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly coursewareUsagePort: CoursewareUsagePort;

  constructor(deps: CoursewareServiceDeps = {}) {
    this.db = deps.db;
    this.coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper(deps.db);
    this.coursewareLevelMapper =
      deps.coursewareLevelMapper ?? new CoursewareLevelMapper(deps.db);
    this.learningProgressMapper =
      deps.learningProgressMapper ?? new LearningProgressMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.coursewareUsagePort =
      deps.coursewareUsagePort ?? new FailClosedCoursewareUsageStub();
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Creates a new courseware catalog entry (always starts DISABLED).
   */
  async createCourseware(
    actorAccountId: string,
    input: CreateCoursewareInput,
    traceId?: string
  ): Promise<CoursewareRecord> {
    const parsed = CreateCoursewareSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    return this.runTx(async (client) => {
      const exists = await this.coursewareMapper.existsNameCaseInsensitive(
        data.nameZh,
        data.nameEn,
        undefined,
        client
      );
      if (exists) {
        throw new ApiError(
          'Courseware Chinese or English name already exists',
          409,
          'COURSEWARE_NAME_EXISTS'
        );
      }

      const created = await this.coursewareMapper.create(
        {
          nameZh: data.nameZh,
          nameEn: data.nameEn,
          introZh: data.introZh,
          introEn: data.introEn,
          coverKey: data.coverKey ?? null,
          status: 'DISABLED',
          createdBy: actorAccountId,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1E_COURSEWARE',
          action: 'CREATE_COURSEWARE',
          targetType: 'COURSEWARE',
          targetId: created.id,
          afterState: {
            nameZh: created.nameZh,
            nameEn: created.nameEn,
            status: created.status,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return created;
    });
  }

  /**
   * Updates mutable fields of a courseware catalog entry.
   */
  async updateCourseware(
    actorAccountId: string,
    coursewareId: string,
    input: UpdateCoursewareInput,
    traceId?: string
  ): Promise<CoursewareRecord> {
    const parsed = UpdateCoursewareSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    return this.runTx(async (client) => {
      const existing = await this.coursewareMapper.findById(coursewareId, client);
      if (!existing) {
        throw new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND');
      }

      if (data.nameZh !== undefined || data.nameEn !== undefined) {
        const exists = await this.coursewareMapper.existsNameCaseInsensitive(
          data.nameZh ?? null,
          data.nameEn ?? null,
          coursewareId,
          client
        );
        if (exists) {
          throw new ApiError(
            'Courseware Chinese or English name already exists',
            409,
            'COURSEWARE_NAME_EXISTS'
          );
        }
      }

      const updated = await this.coursewareMapper.updateCourseware(coursewareId, data, client);
      if (!updated) {
        throw new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND');
      }

      const diff = AuditHelper.computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1E_COURSEWARE',
          action: 'UPDATE_COURSEWARE',
          targetType: 'COURSEWARE',
          targetId: coursewareId,
          beforeState: diff.beforeState,
          afterState: diff.afterState,
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }

  /**
   * Toggles a courseware's status between ACTIVE and DISABLED.
   */
  async toggleStatus(
    actorAccountId: string,
    coursewareId: string,
    status: CoursewareStatus,
    traceId?: string
  ): Promise<CoursewareRecord> {
    const parsed = ToggleCoursewareStatusSchema.safeParse({ status });
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    return this.runTx(async (client) => {
      const existing = await this.coursewareMapper.findById(coursewareId, client);
      if (!existing) {
        throw new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND');
      }

      const updated = await this.coursewareMapper.updateCourseware(
        coursewareId,
        { status: parsed.data.status },
        client
      );
      if (!updated) {
        throw new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1E_COURSEWARE',
          action: 'TOGGLE_COURSEWARE_STATUS',
          targetType: 'COURSEWARE',
          targetId: coursewareId,
          beforeState: { status: existing.status },
          afterState: { status: updated.status },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }

  /**
   * Lists non-deleted coursewares, optionally filtered by status.
   */
  async listCoursewares(statusFilter?: CoursewareStatus | null): Promise<CoursewareRecord[]> {
    return this.coursewareMapper.listAll(statusFilter);
  }

  /**
   * Retrieves a single non-deleted courseware catalog entry by ID.
   */
  async getCoursewareById(coursewareId: string): Promise<CoursewareRecord> {
    const found = await this.coursewareMapper.findById(coursewareId);
    if (!found) {
      throw new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND');
    }
    return found;
  }

  /**
   * Creates a new level under a courseware (0..9 sample images).
   */
  async createLevel(
    actorAccountId: string,
    coursewareId: string,
    input: CreateCoursewareLevelInput,
    traceId?: string
  ): Promise<CoursewareLevelRecord> {
    const parsed = CreateCoursewareLevelSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    return this.runTx(async (client) => {
      const courseware = await this.coursewareMapper.findById(coursewareId, client);
      if (!courseware) {
        throw new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND');
      }

      const levelCount = await this.coursewareLevelMapper.countByCoursewareId(
        coursewareId,
        client
      );
      if (levelCount >= 30) {
        throw new ApiError(
          'Courseware level limit exceeded',
          409,
          'COURSEWARE_LEVEL_LIMIT_EXCEEDED',
          { coursewareId, maxLevels: 30 }
        );
      }

      const created = await this.coursewareLevelMapper.create(
        {
          coursewareId,
          nameEn: data.nameEn,
          sortOrder: data.sortOrder,
          sampleImageKeys: data.sampleImageKeys,
          status: data.status,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1E_COURSEWARE',
          action: 'CREATE_COURSEWARE_LEVEL',
          targetType: 'COURSEWARE_LEVEL',
          targetId: created.id,
          afterState: {
            coursewareId,
            nameEn: created.nameEn,
            sortOrder: created.sortOrder,
            sampleImageCount: created.sampleImageKeys.length,
            status: created.status,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return created;
    });
  }

  /**
   * Updates an existing courseware level (0..9 sample images).
   */
  async updateLevel(
    actorAccountId: string,
    levelId: string,
    input: UpdateCoursewareLevelInput,
    traceId?: string
  ): Promise<CoursewareLevelRecord> {
    const parsed = UpdateCoursewareLevelSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    return this.runTx(async (client) => {
      const existing = await this.coursewareLevelMapper.findById(levelId, client);
      if (!existing) {
        throw new ApiError('Courseware level not found', 404, 'COURSEWARE_LEVEL_NOT_FOUND');
      }

      const updated = await this.coursewareLevelMapper.updateLevel(levelId, data, client);
      if (!updated) {
        throw new ApiError('Courseware level not found', 404, 'COURSEWARE_LEVEL_NOT_FOUND');
      }

      const diff = AuditHelper.computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1E_COURSEWARE',
          action: 'UPDATE_COURSEWARE_LEVEL',
          targetType: 'COURSEWARE_LEVEL',
          targetId: levelId,
          beforeState: diff.beforeState,
          afterState: diff.afterState,
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }

  /**
   * Lists non-deleted levels for a courseware.
   */
  async listLevels(
    coursewareId: string,
    activeOnly: boolean = false
  ): Promise<CoursewareLevelRecord[]> {
    return this.coursewareLevelMapper.listByCoursewareId(coursewareId, activeOnly);
  }

  /**
   * Soft-deletes a courseware after checking fail-closed usage guard and learning progress references.
   */
  async deleteCourseware(
    actorAccountId: string,
    coursewareId: string,
    traceId?: string
  ): Promise<void> {
    if (!this.coursewareUsagePort.isReady()) {
      throw new ApiError('Courseware usage guard is not ready', 503, 'GUARD_NOT_READY');
    }

    await this.runTx(async (client) => {
      const existing = await this.coursewareMapper.findById(coursewareId, client);
      if (!existing) {
        throw new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND');
      }

      const referencedInProgress =
        await this.learningProgressMapper.existsAnyByCoursewareId(coursewareId, client);
      const inUseDownstream = await this.coursewareUsagePort.isCoursewareOrLevelInUse(
        coursewareId,
        undefined,
        client
      );
      if (referencedInProgress || inUseDownstream) {
        throw new ApiError(
          'Courseware is currently in use and cannot be deleted',
          409,
          'COURSEWARE_IN_USE'
        );
      }

      await this.coursewareMapper.softDelete(coursewareId, client);

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1E_COURSEWARE',
          action: 'DELETE_COURSEWARE',
          targetType: 'COURSEWARE',
          targetId: coursewareId,
          beforeState: { status: existing.status },
          afterState: { deleted: true },
          traceId: traceId ?? null,
        },
        client
      );
    });
  }

  /**
   * Soft-deletes a courseware level after checking fail-closed usage guard and learning progress references.
   */
  async deleteLevel(
    actorAccountId: string,
    levelId: string,
    traceId?: string
  ): Promise<void> {
    if (!this.coursewareUsagePort.isReady()) {
      throw new ApiError('Courseware usage guard is not ready', 503, 'GUARD_NOT_READY');
    }

    await this.runTx(async (client) => {
      const existing = await this.coursewareLevelMapper.findById(levelId, client);
      if (!existing) {
        throw new ApiError('Courseware level not found', 404, 'COURSEWARE_LEVEL_NOT_FOUND');
      }

      const referencedInProgress =
        await this.learningProgressMapper.existsAnyByLevelId(levelId, client);
      const inUseDownstream = await this.coursewareUsagePort.isCoursewareOrLevelInUse(
        existing.coursewareId,
        levelId,
        client
      );
      if (referencedInProgress || inUseDownstream) {
        throw new ApiError(
          'Courseware level is currently in use and cannot be deleted',
          409,
          'COURSEWARE_IN_USE'
        );
      }

      await this.coursewareLevelMapper.softDelete(levelId, client);

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1E_COURSEWARE',
          action: 'DELETE_COURSEWARE_LEVEL',
          targetType: 'COURSEWARE_LEVEL',
          targetId: levelId,
          beforeState: { coursewareId: existing.coursewareId, nameEn: existing.nameEn },
          afterState: { deleted: true },
          traceId: traceId ?? null,
        },
        client
      );
    });
  }
}
