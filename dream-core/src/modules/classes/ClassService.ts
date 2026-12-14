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
import { LearningProgressMapper } from '../../db/LearningProgressMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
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

export interface ClassServiceDeps {
  db?: DatabaseService;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  learningProgressMapper?: LearningProgressMapper;
  coursewareLevelMapper?: CoursewareLevelMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  auditLogMapper?: AuditLogMapper;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
}

/**
 * L2 domain service managing M1C 1vN group classes, short-name uniqueness,
 * optional learning progress carry-over, and archival guards.
 */
export class ClassService {
  private readonly db?: DatabaseService;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly learningProgressMapper: LearningProgressMapper;
  private readonly coursewareLevelMapper: CoursewareLevelMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly classLifecycleGuardPort: ClassLifecycleGuardPort;

  constructor(deps: ClassServiceDeps = {}) {
    this.db = deps.db;
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.learningProgressMapper =
      deps.learningProgressMapper ?? new LearningProgressMapper(deps.db);
    this.coursewareLevelMapper =
      deps.coursewareLevelMapper ?? new CoursewareLevelMapper(deps.db);
    this.monitorProfileMapper =
      deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.teacherProfileMapper =
      deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.classLifecycleGuardPort =
      deps.classLifecycleGuardPort ?? new FailClosedClassLifecycleGuardStub();
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * A selected teacher must exist, be ACTIVE, and have no scheduled resignation date.
   */
  private async assertTeacherAssignable(
    teacherProfileId: string | null | undefined,
    client: PoolClient
  ): Promise<void> {
    if (teacherProfileId === undefined || teacherProfileId === null) {
      return;
    }

    const teacher = await this.teacherProfileMapper.findById(teacherProfileId, client);
    if (!teacher || teacher.status !== 'ACTIVE' || teacher.resignationDate !== null) {
      throw new ApiError(
        'Selected teacher must exist, be ACTIVE, and have no resignation date',
        409,
        'CLASS_TEACHER_NOT_ACTIVE'
      );
    }
  }

  /**
   * The owning monitor profile must exist and be ACTIVE at class creation time.
   */
  private async assertMonitorActive(
    monitorProfileId: string,
    client: PoolClient
  ): Promise<void> {
    const monitor = await this.monitorProfileMapper.findById(monitorProfileId, client);
    if (!monitor || monitor.status !== 'ACTIVE') {
      throw new ApiError(
        'Selected monitor must exist and be ACTIVE',
        409,
        'CLASS_MONITOR_NOT_ACTIVE'
      );
    }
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

      await this.assertMonitorActive(data.monitorProfileId, client);
      await this.assertTeacherAssignable(data.teacherProfileId, client);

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

      // Phase 2 (first order placed, never scheduled) locks capacity and price.
      // Phase 3 (first lesson scheduled) additionally locks the assigned teacher.
      // Only actual value changes are rejected; echoing the persisted value is a no-op.
      const scheduleLocked = existing.firstScheduledAt !== null;
      const orderLocked = existing.hasEverOrdered || scheduleLocked;

      if (orderLocked) {
        if (
          data.maxStudents !== undefined &&
          data.maxStudents !== existing.maxStudents
        ) {
          throw new ApiError(
            'Max students is locked after the first order',
            409,
            'CLASS_FIELD_LOCKED_AFTER_ORDER'
          );
        }
        if (
          data.feePointsPerLesson !== undefined &&
          data.feePointsPerLesson !== existing.feePointsPerLesson
        ) {
          throw new ApiError(
            'Fee points per lesson is locked after the first order',
            409,
            'CLASS_FIELD_LOCKED_AFTER_ORDER'
          );
        }
      }

      if (
        scheduleLocked &&
        data.teacherProfileId !== undefined &&
        data.teacherProfileId !== existing.teacherProfileId
      ) {
        throw new ApiError(
          'Teacher is locked after the first scheduled lesson',
          409,
          'CLASS_FIELD_LOCKED_AFTER_SCHEDULE'
        );
      }

      // Eligibility applies only when the caller actually selects or changes the
      // teacher. Resubmitting the persisted teacher must not block unrelated edits
      // (e.g. rename or auto-renewal pause) while that teacher is resigning.
      const teacherChanged =
        data.teacherProfileId !== undefined &&
        data.teacherProfileId !== existing.teacherProfileId;
      if (teacherChanged) {
        await this.assertTeacherAssignable(data.teacherProfileId, client);
      }

      if (
        data.maxStudents !== undefined &&
        data.maxStudents !== existing.maxStudents
      ) {
        const activeMemberCount = await this.classStudentMapper.countActiveByClassId(
          classId,
          client
        );
        if (data.maxStudents < activeMemberCount) {
          throw new ApiError(
            'Max students cannot be below the current active member count',
            409,
            'CLASS_MAX_STUDENTS_BELOW_ACTIVE_COUNT'
          );
        }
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

      await this.classLifecycleGuardPort.assertCanArchive(classId, client);

      const archived = await this.classMapper.markArchived(classId, client);
      if (!archived) {
        throw new ApiError('Failed to archive class', 409, 'CLASS_NOT_ACTIVE');
      }

      const archivedMembers = await this.classStudentMapper.archiveActiveMembersByClass(
        classId,
        actorAccountId,
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1C_CLASS',
          action: 'ARCHIVE_CLASS',
          targetType: 'CLASS',
          targetId: classId,
          beforeState: { status: existing.status },
          afterState: {
            status: archived.status,
            archivedAt: archived.archivedAt,
            archivedMemberCount: archivedMembers.length,
            autoRenewalPaused: archived.autoRenewalPaused,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return archived;
    });
  }
}
