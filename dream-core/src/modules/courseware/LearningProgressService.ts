/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import { CoursewareLevelMapper } from '../../db/CoursewareLevelMapper.js';
import { CoursewareMapper } from '../../db/CoursewareMapper.js';
import { LearningProgressMapper } from '../../db/LearningProgressMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import type {
  CoursewareLevelRecord,
  CoursewareRecord,
  LearningProgressRecord,
  LearningProgressTargetType,
  LearningProgressUpdateAuditMeta,
  TeacherUpdateStatsMap,
} from '../../types/classCourseware.types.js';
import { SystemConfigService } from '../shared/SystemConfigService.js';
import {
  LearningProgressActor,
  LearningProgressAuthPort,
  LearningProgressViewDto,
  PrivacyScanResult,
  PrivacyScanStudentIdentity,
  SaveLearningProgressConfigInput,
  SaveLearningProgressConfigSchema,
  UpdateLearningProgressNoteInput,
  UpdateLearningProgressNoteSchema,
} from './courseware.types.js';
import { ProcessNotePrivacyScanner } from './ProcessNotePrivacyScanner.js';

const DEFAULT_STALE_WARNING_DAYS = 180;
const MS_PER_DAY = 86_400_000;

export interface LearningProgressServiceDeps {
  db?: DatabaseService;
  learningProgressMapper?: LearningProgressMapper;
  coursewareMapper?: CoursewareMapper;
  coursewareLevelMapper?: CoursewareLevelMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  studentProfileMapper?: StudentProfileMapper;
  auditLogMapper?: AuditLogMapper;
  privacyScanner?: ProcessNotePrivacyScanner;
  learningProgressAuthPort?: LearningProgressAuthPort;
  now?: () => number;
}

function selectPrimaryTeacherProfileId(stats: TeacherUpdateStatsMap): string | null {
  let bestId: string | null = null;
  let bestCount = -1;
  let bestLastAtMs = -1;

  for (const [teacherProfileId, entry] of Object.entries(stats)) {
    const entryLastAtMs = Date.parse(entry.lastAt);
    const normalizedLastAtMs = Number.isFinite(entryLastAtMs) ? entryLastAtMs : 0;
    if (
      entry.count > bestCount ||
      (entry.count === bestCount && normalizedLastAtMs > bestLastAtMs)
    ) {
      bestId = teacherProfileId;
      bestCount = entry.count;
      bestLastAtMs = normalizedLastAtMs;
    }
  }

  return bestId;
}

/**
 * L2 domain service managing M1E learning progress bindings, level/note updates,
 * class-note privacy scanning, teacher contribution tracking, and 180-day stale detection.
 */
export class LearningProgressService {
  private readonly db?: DatabaseService;
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly coursewareMapper: CoursewareMapper;
  private readonly coursewareLevelMapper: CoursewareLevelMapper;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly privacyScanner: ProcessNotePrivacyScanner;
  private readonly learningProgressAuthPort?: LearningProgressAuthPort;
  private readonly now: () => number;

  constructor(deps: LearningProgressServiceDeps = {}) {
    this.db = deps.db;
    this.learningProgressMapper =
      deps.learningProgressMapper ?? new LearningProgressMapper(deps.db);
    this.coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper(deps.db);
    this.coursewareLevelMapper =
      deps.coursewareLevelMapper ?? new CoursewareLevelMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.privacyScanner = deps.privacyScanner ?? new ProcessNotePrivacyScanner();
    this.learningProgressAuthPort = deps.learningProgressAuthPort;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Enforces the terminal-state read-only lock for non-admin actors. Reads remain allowed;
   * every write path calls this before the ownership port so the caller receives the precise
   * `LEARNING_PROGRESS_READ_ONLY` code rather than a generic 403.
   */
  private async assertWritableTarget(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    client: PoolClient
  ): Promise<void> {
    if (actor.role === 'admin') {
      return;
    }

    if (targetType === 'CLASS') {
      const groupClass = await this.classMapper.findById(targetId, client);
      if (
        groupClass &&
        (groupClass.status === 'ARCHIVED' || groupClass.status === 'DISSOLVED_EARLY')
      ) {
        throw new ApiError(
          'Learning progress is read-only for archived or dissolved classes',
          403,
          'LEARNING_PROGRESS_READ_ONLY'
        );
      }
      return;
    }

    const student = await this.studentProfileMapper.findById(targetId, client);
    if (student && student.status !== 'ACTIVE' && student.status !== 'UNBOUND') {
      throw new ApiError(
        'Learning progress is read-only for archived or non-writable students',
        403,
        'LEARNING_PROGRESS_READ_ONLY'
      );
    }
  }

  /**
   * Delegates ownership checks to the DI auth port. Writes fail closed when the port is
   * absent (admin-only). Reads also fail closed unless the caller is an internal
   * aggregation that explicitly opts into `trustedInternal`.
   */
  private async assertTargetAccess(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    action: 'read' | 'manage' | 'bind' | 'update',
    client?: PoolClient,
    options?: { trustedInternal?: boolean }
  ): Promise<void> {
    if (actor.role === 'admin') {
      return;
    }

    const port = this.learningProgressAuthPort;
    if (!port) {
      if (action === 'read' && options?.trustedInternal === true) {
        return;
      }
      throw new ApiError('Forbidden to access learning progress', 403, 'FORBIDDEN');
    }

    const allowed =
      action === 'read'
        ? await port.assertCanReadProgress(actor, targetType, targetId, client)
        : action === 'bind'
          ? port.assertCanBindCourseware
            ? await port.assertCanBindCourseware(actor, targetType, targetId, client)
            : await port.assertCanManageBindings(actor, targetType, targetId, client)
          : action === 'manage'
            ? await port.assertCanManageBindings(actor, targetType, targetId, client)
            : await port.assertCanUpdateProgress(actor, targetType, targetId, client);

    if (!allowed) {
      throw new ApiError('Forbidden to access learning progress', 403, 'FORBIDDEN');
    }
  }

  private async loadClassStudentIdentities(
    classId: string,
    client: PoolClient
  ): Promise<PrivacyScanStudentIdentity[]> {
    const members = await this.classStudentMapper.listByClassId(
      classId,
      ['ACTIVE', 'REMOVED', 'CLASS_ARCHIVED_READONLY'],
      client
    );
    if (members.length === 0) {
      return [];
    }

    const profiles = await Promise.all(
      members.map((member) => this.studentProfileMapper.findById(member.studentProfileId, client))
    );

    const identities: PrivacyScanStudentIdentity[] = [];
    for (const profile of profiles) {
      if (profile) {
        identities.push({
          realName: profile.realName,
          englishName: profile.englishName,
          nickname: profile.nickname,
        });
      }
    }
    return identities;
  }

  /**
   * Binds a courseware (and optional starting level/note) to a STUDENT or CLASS target.
   */
  async bindCourseware(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    input: SaveLearningProgressConfigInput,
    traceId?: string
  ): Promise<LearningProgressRecord> {
    const parsed = SaveLearningProgressConfigSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    return this.runTx(async (client) => {
      await this.assertWritableTarget(actor, targetType, targetId, client);
      await this.assertTargetAccess(actor, targetType, targetId, 'bind', client);

      const courseware = await this.coursewareMapper.findById(data.coursewareId, client);
      if (!courseware) {
        throw new ApiError('Courseware not found', 404, 'COURSEWARE_NOT_FOUND');
      }
      if (courseware.status !== 'ACTIVE') {
        throw new ApiError('Courseware is disabled', 409, 'COURSEWARE_DISABLED', {
          coursewareId: data.coursewareId,
        });
      }

      if (data.currentLevelId) {
        const level = await this.coursewareLevelMapper.findById(data.currentLevelId, client);
        if (!level || level.coursewareId !== data.coursewareId) {
          throw new ApiError(
            'Courseware level does not match courseware',
            400,
            'INVALID_COURSEWARE_LEVEL_MISMATCH'
          );
        }
        if (level.status !== 'ACTIVE') {
          throw new ApiError('Courseware level is disabled', 409, 'COURSEWARE_LEVEL_DISABLED', {
            levelId: level.id,
          });
        }
      }

      const activeBindings = await this.learningProgressMapper.listActiveByTarget(
        targetType,
        targetId,
        client
      );
      if (activeBindings.some((binding) => binding.coursewareId === data.coursewareId)) {
        throw new ApiError(
          'Courseware is already bound to this target',
          409,
          'COURSEWARE_ALREADY_BOUND',
          { coursewareId: data.coursewareId }
        );
      }
      if (activeBindings.length >= 6) {
        throw new ApiError(
          'Learning progress binding limit exceeded',
          409,
          'COURSEWARE_LIMIT_EXCEEDED',
          { maxBindings: 6 }
        );
      }

      let privacyResult: PrivacyScanResult = { matchedWords: [], privacyConfirmOverride: false };
      if (targetType === 'CLASS' && data.processNote.trim().length > 0) {
        const identities = await this.loadClassStudentIdentities(targetId, client);
        privacyResult = this.privacyScanner.scan(
          data.processNote,
          identities,
          data.confirmMatchedWords
        );
      }

      const nowDate = new Date(this.now());
      const isTeacher = actor.role === 'teacher' && Boolean(actor.teacherProfileId);
      const initialStats: TeacherUpdateStatsMap =
        isTeacher && actor.teacherProfileId
          ? {
              [actor.teacherProfileId]: {
                count: 1,
                lastAt: nowDate.toISOString(),
              },
            }
          : {};

      const bound = await this.learningProgressMapper.bindCourseware(
        {
          targetType,
          targetId,
          coursewareId: data.coursewareId,
          currentLevelId: data.currentLevelId ?? null,
          processNote: data.processNote,
          sortOrder: data.sortOrder,
          lastUpdatedByAccountId: actor.accountId,
          lastUpdatedByRole: actor.role,
          lastUpdatedAt: nowDate,
          lastTeacherUpdatedAt: isTeacher ? nowDate : null,
          primaryTeacherProfileId:
            isTeacher && actor.teacherProfileId ? actor.teacherProfileId : null,
          teacherUpdateStats: initialStats,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M1E_COURSEWARE',
          action: 'BIND_LEARNING_PROGRESS',
          targetType: 'LEARNING_PROGRESS',
          targetId: bound.id,
          afterState: {
            targetType,
            targetId,
            coursewareId: bound.coursewareId,
            currentLevelId: bound.currentLevelId,
            ...(privacyResult.privacyConfirmOverride
              ? {
                  privacyConfirmOverride: true,
                  matchedWords: privacyResult.matchedWords,
                }
              : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return bound;
    });
  }

  /**
   * Updates `currentLevelId` and/or `processNote` with optimistic locking,
   * class privacy scanning, and teacher contribution tracking.
   */
  async updateProgress(
    actor: LearningProgressActor,
    progressId: string,
    input: UpdateLearningProgressNoteInput,
    traceId?: string,
    options?: { client?: PoolClient; trustedInternal?: boolean }
  ): Promise<LearningProgressRecord> {
    const parsed = UpdateLearningProgressNoteSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    const execute = async (client: PoolClient): Promise<LearningProgressRecord> => {
      const existing = await this.learningProgressMapper.findByIdForUpdate(progressId, client);
      if (!existing || existing.status !== 'ACTIVE') {
        throw new ApiError('Learning progress not found', 404, 'LEARNING_PROGRESS_NOT_FOUND');
      }

      await this.assertWritableTarget(actor, existing.targetType, existing.targetId, client);
      if (options?.trustedInternal !== true) {
        await this.assertTargetAccess(
          actor,
          existing.targetType,
          existing.targetId,
          'update',
          client
        );
      }

      if (existing.version !== data.version) {
        throw new ApiError(
          'Learning progress was modified concurrently',
          409,
          'STALE_DATA_CONFLICT'
        );
      }

      const nextLevelId =
        data.currentLevelId !== undefined ? data.currentLevelId : existing.currentLevelId;
      const nextProcessNote =
        data.processNote !== undefined ? data.processNote : existing.processNote;

      if (
        data.currentLevelId !== undefined &&
        data.currentLevelId !== null &&
        data.currentLevelId !== existing.currentLevelId
      ) {
        const level = await this.coursewareLevelMapper.findById(data.currentLevelId, client);
        if (!level || level.coursewareId !== existing.coursewareId) {
          throw new ApiError(
            'Courseware level does not match courseware',
            400,
            'INVALID_COURSEWARE_LEVEL_MISMATCH'
          );
        }
        if (level.status !== 'ACTIVE') {
          throw new ApiError('Courseware level is disabled', 409, 'COURSEWARE_LEVEL_DISABLED', {
            levelId: level.id,
          });
        }
      }

      let privacyResult: PrivacyScanResult = { matchedWords: [], privacyConfirmOverride: false };
      if (existing.targetType === 'CLASS' && nextProcessNote.trim().length > 0) {
        const identities = await this.loadClassStudentIdentities(existing.targetId, client);
        privacyResult = this.privacyScanner.scan(
          nextProcessNote,
          identities,
          data.confirmMatchedWords
        );
      }

      const levelChanged = nextLevelId !== existing.currentLevelId;
      const noteChanged = nextProcessNote !== existing.processNote;
      const isSubstantiveChange = levelChanged || noteChanged;

      const nowDate = new Date(this.now());
      const auditMeta: LearningProgressUpdateAuditMeta = {
        lastUpdatedByAccountId: actor.accountId,
        lastUpdatedByRole: actor.role,
        lastUpdatedAt: nowDate,
      };

      if (actor.role === 'teacher' && actor.teacherProfileId && isSubstantiveChange) {
        const updatedStats: TeacherUpdateStatsMap = { ...existing.teacherUpdateStats };
        const prevEntry = updatedStats[actor.teacherProfileId];
        updatedStats[actor.teacherProfileId] = {
          count: (prevEntry?.count ?? 0) + 1,
          lastAt: nowDate.toISOString(),
        };

        auditMeta.lastTeacherUpdatedAt = nowDate;
        auditMeta.teacherUpdateStats = updatedStats;
        auditMeta.primaryTeacherProfileId = selectPrimaryTeacherProfileId(updatedStats);
      }

      const updated = await this.learningProgressMapper.updateProgressOptimistic(
        progressId,
        nextLevelId,
        nextProcessNote,
        data.version,
        auditMeta,
        client
      );
      if (!updated) {
        throw new ApiError(
          'Learning progress was modified concurrently',
          409,
          'STALE_DATA_CONFLICT'
        );
      }

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M1E_COURSEWARE',
          action: 'UPDATE_LEARNING_PROGRESS',
          targetType: 'LEARNING_PROGRESS',
          targetId: progressId,
          beforeState: {
            currentLevelId: existing.currentLevelId,
            processNote: existing.processNote,
            version: existing.version,
          },
          afterState: {
            currentLevelId: updated.currentLevelId,
            processNote: updated.processNote,
            version: updated.version,
            ...(privacyResult.privacyConfirmOverride
              ? {
                  privacyConfirmOverride: true,
                  matchedWords: privacyResult.matchedWords,
                }
              : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    };

    if (options?.client) {
      return execute(options.client);
    }
    return this.runTx(execute);
  }

  /**
   * Soft-removes an ACTIVE learning progress binding (target inferred from the record),
   * enforcing the terminal-state read-only lock and binding-management ownership.
   */
  async removeProgress(
    actor: LearningProgressActor,
    progressId: string,
    traceId?: string
  ): Promise<LearningProgressRecord> {
    return this.runTx(async (client) => {
      const existing = await this.learningProgressMapper.findByIdForUpdate(progressId, client);
      if (!existing || existing.status !== 'ACTIVE') {
        throw new ApiError('Learning progress not found', 404, 'LEARNING_PROGRESS_NOT_FOUND');
      }

      await this.assertWritableTarget(actor, existing.targetType, existing.targetId, client);
      await this.assertTargetAccess(
        actor,
        existing.targetType,
        existing.targetId,
        'manage',
        client
      );

      const removed = await this.learningProgressMapper.removeBinding(progressId, client);
      if (!removed) {
        throw new ApiError('Learning progress not found', 404, 'LEARNING_PROGRESS_NOT_FOUND');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M1E_COURSEWARE',
          action: 'REMOVE_LEARNING_PROGRESS',
          targetType: 'LEARNING_PROGRESS',
          targetId: progressId,
          beforeState: { status: existing.status },
          afterState: { status: removed.status },
          traceId: traceId ?? null,
        },
        client
      );

      return removed;
    });
  }

  /**
   * Lists active learning progress records for a target and computes `isStale180d`
   * from `courseware_stale_warning_days` (default 180).
   */
  async listTargetProgress(
    actor: LearningProgressActor,
    targetType: LearningProgressTargetType,
    targetId: string,
    systemConfigService?: SystemConfigService,
    options?: { trustedInternal?: boolean }
  ): Promise<LearningProgressViewDto[]> {
    await this.assertTargetAccess(
      actor,
      targetType,
      targetId,
      'read',
      undefined,
      options
    );

    const records = await this.learningProgressMapper.listActiveByTarget(targetType, targetId);

    let staleWarningDays = DEFAULT_STALE_WARNING_DAYS;
    if (systemConfigService) {
      try {
        const configured = await systemConfigService.getConfigValue<unknown>(
          'courseware_stale_warning_days'
        );
        if (typeof configured === 'number' && Number.isFinite(configured) && configured > 0) {
          staleWarningDays = configured;
        }
      } catch (err) {
        if (!(err instanceof ApiError && err.errorCode === 'CONFIG_NOT_FOUND')) {
          throw err;
        }
      }
    }

    const nowMs = this.now();
    const thresholdMs = staleWarningDays * MS_PER_DAY;

    const coursewareCache = new Map<string, Promise<CoursewareRecord | null>>();
    const levelCache = new Map<string, Promise<CoursewareLevelRecord | null>>();
    const loadCourseware = (coursewareId: string): Promise<CoursewareRecord | null> => {
      let cached = coursewareCache.get(coursewareId);
      if (!cached) {
        cached = this.coursewareMapper.findById(coursewareId);
        coursewareCache.set(coursewareId, cached);
      }
      return cached;
    };
    const loadLevel = (levelId: string): Promise<CoursewareLevelRecord | null> => {
      let cached = levelCache.get(levelId);
      if (!cached) {
        cached = this.coursewareLevelMapper.findById(levelId);
        levelCache.set(levelId, cached);
      }
      return cached;
    };

    return Promise.all(
      records.map(async (record) => {
        const refDate = record.lastTeacherUpdatedAt ?? record.boundAt;
        const isStale180d = nowMs - refDate.getTime() >= thresholdMs;
        const [courseware, level] = await Promise.all([
          loadCourseware(record.coursewareId),
          record.currentLevelId ? loadLevel(record.currentLevelId) : Promise.resolve(null),
        ]);
        return {
          ...record,
          isStale180d,
          coursewareNameZh: courseware?.nameZh ?? null,
          coursewareNameEn: courseware?.nameEn ?? null,
          coursewareStatus: courseware?.status ?? null,
          currentLevelNameEn: level?.nameEn ?? null,
          currentLevelStatus: level?.status ?? null,
        };
      })
    );
  }
}
