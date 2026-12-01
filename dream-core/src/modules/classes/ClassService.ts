/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CoursewareLevelMapper } from '../../db/CoursewareLevelMapper.js';
import { LearningProgressMapper } from '../../db/LearningProgressMapper.js';
import type {
  GroupClassListFilter,
  GroupClassRecord,
} from '../../types/classCourseware.types.js';
import { AuditHelper } from '../shared/AuditHelper.js';
import {
  ClassLifecycleGuardPort,
  CreateGroupClassInput,
  CreateGroupClassSchema,
  FailClosedClassLifecycleGuardStub,
  UpdateGroupClassInput,
  UpdateGroupClassSchema,
} from './classes.types.js';

const UNASSIGNED_REMIND_HOURS = 336; // 14 days
const MS_PER_HOUR = 3_600_000;

export interface ClassServiceDeps {
  db?: DatabaseService;
  classMapper?: ClassMapper;
  learningProgressMapper?: LearningProgressMapper;
  coursewareLevelMapper?: CoursewareLevelMapper;
  auditLogMapper?: AuditLogMapper;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
  now?: () => number;
}

/**
 * L2 domain service managing M1C 1vN group classes, short-name uniqueness,
 * optional learning progress carry-over, archival guards, and unassigned reminders.
 */
export class ClassService {
  private readonly db?: DatabaseService;
  private readonly classMapper: ClassMapper;
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly coursewareLevelMapper: CoursewareLevelMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly classLifecycleGuardPort: ClassLifecycleGuardPort;
  private readonly now: () => number;

  constructor(deps: ClassServiceDeps = {}) {
    this.db = deps.db;
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.learningProgressMapper =
      deps.learningProgressMapper ?? new LearningProgressMapper(deps.db);
    this.coursewareLevelMapper =
      deps.coursewareLevelMapper ?? new CoursewareLevelMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.classLifecycleGuardPort =
      deps.classLifecycleGuardPort ?? new FailClosedClassLifecycleGuardStub();
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Creates a new 1vN group class, enforcing case-insensitive shortName uniqueness
   * and optionally carrying over active learning progress from a source class.
   */
  async createClass(
    actorAccountId: string,
    input: CreateGroupClassInput,
    traceId?: string
  ): Promise<GroupClassRecord> {
    const parsed = CreateGroupClassSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    return this.runTx(async (client) => {
      const shortNameExists = await this.classMapper.existsShortNameCaseInsensitive(
        data.shortName,
        undefined,
        client
      );
      if (shortNameExists) {
        throw new ApiError(
          'Class short name is already taken',
          409,
          'CLASS_SHORT_NAME_TAKEN'
        );
      }

      const created = await this.classMapper.create(
        {
          name: data.name,
          shortName: data.shortName,
          monitorProfileId: data.monitorProfileId,
          teacherProfileId: data.teacherProfileId ?? null,
          maxStudents: data.maxStudents,
          feePointsPerLesson: data.feePointsPerLesson,
          createdBy: actorAccountId,
        },
        client
      );

      let carriedCount = 0;
      if (data.carryOverLearningProgress) {
        const { sourceClassId, progressIds } = data.carryOverLearningProgress;
        const sourceClass = await this.classMapper.findById(sourceClassId, client);
        if (!sourceClass) {
          throw new ApiError('Source class not found', 404, 'CLASS_NOT_FOUND');
        }

        const sourceBindings = await this.learningProgressMapper.listActiveByTarget(
          'CLASS',
          sourceClassId,
          client
        );
        const filterSet = progressIds ? new Set(progressIds) : null;
        const bindingsToCarry = filterSet
          ? sourceBindings.filter((b) => filterSet.has(b.id))
          : sourceBindings;

        for (const binding of bindingsToCarry) {
          if (binding.currentLevelId) {
            const level = await this.coursewareLevelMapper.findById(
              binding.currentLevelId,
              client
            );
            if (!level || level.coursewareId !== binding.coursewareId) {
              throw new ApiError(
                'Courseware level does not match courseware',
                400,
                'INVALID_COURSEWARE_LEVEL_MISMATCH'
              );
            }
          }

          await this.learningProgressMapper.bindCourseware(
            {
              targetType: 'CLASS',
              targetId: created.id,
              coursewareId: binding.coursewareId,
              currentLevelId: binding.currentLevelId,
              processNote: binding.processNote,
              sortOrder: binding.sortOrder,
              lastUpdatedByAccountId: binding.lastUpdatedByAccountId,
              lastUpdatedByRole: binding.lastUpdatedByRole,
              lastUpdatedAt: binding.lastUpdatedAt,
              lastTeacherUpdatedAt: binding.lastTeacherUpdatedAt,
              primaryTeacherProfileId: binding.primaryTeacherProfileId,
              teacherUpdateStats: binding.teacherUpdateStats,
            },
            client
          );
          carriedCount += 1;
        }
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1C_CLASS',
          action: 'CREATE_CLASS',
          targetType: 'CLASS',
          targetId: created.id,
          afterState: {
            name: created.name,
            shortName: created.shortName,
            monitorProfileId: created.monitorProfileId,
            teacherProfileId: created.teacherProfileId,
            maxStudents: created.maxStudents,
            feePointsPerLesson: created.feePointsPerLesson,
            carriedLearningProgressCount: carriedCount,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return created;
    });
  }

  /**
   * Updates mutable attributes of an ACTIVE group class.
   */
  async updateClass(
    actorAccountId: string,
    classId: string,
    input: UpdateGroupClassInput,
    traceId?: string
  ): Promise<GroupClassRecord> {
    const parsed = UpdateGroupClassSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    return this.runTx(async (client) => {
      const existing = await this.classMapper.findByIdForUpdate(classId, client);
      if (!existing) {
        throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
      }

      if (existing.status !== 'ACTIVE') {
        throw new ApiError('Only ACTIVE classes can be updated', 409, 'CLASS_NOT_ACTIVE');
      }

      if (data.shortName !== undefined) {
        const shortNameTaken = await this.classMapper.existsShortNameCaseInsensitive(
          data.shortName,
          classId,
          client
        );
        if (shortNameTaken) {
          throw new ApiError(
            'Class short name is already taken',
            409,
            'CLASS_SHORT_NAME_TAKEN'
          );
        }
      }

      const updated = await this.classMapper.updateClass(classId, data, client);
      if (!updated) {
        throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
      }

      const diff = AuditHelper.computeFieldDiff(
        existing as unknown as Record<string, unknown>,
        updated as unknown as Record<string, unknown>
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1C_CLASS',
          action: 'UPDATE_CLASS',
          targetType: 'CLASS',
          targetId: classId,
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
   * Lists group classes matching optional filter criteria.
   */
  async listClasses(filter: GroupClassListFilter = {}): Promise<GroupClassRecord[]> {
    return this.classMapper.listByFilter(filter);
  }

  /**
   * Retrieves a single non-deleted group class by ID.
   */
  async getClassById(classId: string): Promise<GroupClassRecord> {
    const found = await this.classMapper.findById(classId);
    if (!found) {
      throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
    }
    return found;
  }

  /**
   * Archives an ACTIVE group class after checking the fail-closed lifecycle guard.
   */
  async archiveClass(
    actorAccountId: string,
    classId: string,
    traceId?: string
  ): Promise<GroupClassRecord> {
    if (!this.classLifecycleGuardPort.isReady()) {
      throw new ApiError('Class lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
    }

    return this.runTx(async (client) => {
      const existing = await this.classMapper.findByIdForUpdate(classId, client);
      if (!existing) {
        throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
      }

      if (existing.status !== 'ACTIVE') {
        throw new ApiError('Only ACTIVE classes can be archived', 409, 'CLASS_NOT_ACTIVE');
      }

      await this.classLifecycleGuardPort.assertCanArchiveOrDissolve(classId, client);

      const archived = await this.classMapper.markArchived(classId, client);
      if (!archived) {
        throw new ApiError('Failed to archive class', 409, 'CLASS_NOT_ACTIVE');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1C_CLASS',
          action: 'ARCHIVE_CLASS',
          targetType: 'CLASS',
          targetId: classId,
          beforeState: { status: existing.status },
          afterState: { status: archived.status, archivedAt: archived.archivedAt },
          traceId: traceId ?? null,
        },
        client
      );

      return archived;
    });
  }

  /**
   * Finds ACTIVE unassigned classes created at least 14 days (336 hours) ago
   * for `dailyUnassignedClassRemind.job.ts`.
   */
  async findUnassignedClassesForRemind(now?: Date): Promise<GroupClassRecord[]> {
    const referenceMs = now ? now.getTime() : this.now();
    const cutoffCreatedAt = new Date(referenceMs - UNASSIGNED_REMIND_HOURS * MS_PER_HOUR);
    return this.classMapper.findUnassignedClassesForRemind(cutoffCreatedAt);
  }
}
