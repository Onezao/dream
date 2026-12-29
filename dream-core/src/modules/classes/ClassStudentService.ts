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
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import type {
  ClassStudentMemberRecord,
  ClassStudentRecord,
  ClassStudentStatus,
} from '../../types/classCourseware.types.js';
import {
  BindClassStudentInput,
  BindClassStudentSchema,
  ClassStudentCandidateDto,
  SearchClassStudentCandidatesQuerySchema,
} from './classes.types.js';

export interface ClassStudentServiceDeps {
  db?: DatabaseService;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  studentProfileMapper?: StudentProfileMapper;
  auditLogMapper?: AuditLogMapper;
}

/**
 * L2 domain service managing student memberships inside M1C 1vN group classes.
 */
export class ClassStudentService {
  private readonly db?: DatabaseService;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly auditLogMapper: AuditLogMapper;

  constructor(deps: ClassStudentServiceDeps = {}) {
    this.db = deps.db;
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Binds a student to an ACTIVE group class, enforcing capacity limit (`maxStudents`)
   * without blocking on class `shortName`.
   */
  async bindStudent(
    actorAccountId: string,
    classId: string,
    input: BindClassStudentInput,
    traceId?: string
  ): Promise<ClassStudentRecord> {
    const parsed = BindClassStudentSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const { studentProfileId } = parsed.data;

    return this.runTx(async (client) => {
      const groupClass = await this.classMapper.findByIdForUpdate(classId, client);
      if (!groupClass) {
        throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
      }

      if (groupClass.status !== 'ACTIVE') {
        throw new ApiError('Class is not active', 409, 'CLASS_NOT_ACTIVE');
      }

      const student = await this.studentProfileMapper.findById(studentProfileId, client);
      if (!student) {
        throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
      }
      if (student.status !== 'ACTIVE' && student.status !== 'UNBOUND') {
        throw new ApiError(
          'Only ACTIVE or UNBOUND students can be bound to a class',
          400,
          'STUDENT_NOT_ACTIVE_FOR_CLASS',
          { studentProfileId, status: student.status }
        );
      }

      const activeMembers = await this.classStudentMapper.listByClassId(
        classId,
        ['ACTIVE'],
        client
      );
      if (activeMembers.some((member) => member.studentProfileId === studentProfileId)) {
        throw new ApiError(
          'Student is already an active member of this class',
          409,
          'STUDENT_ALREADY_IN_CLASS'
        );
      }

      const activeCount = await this.classStudentMapper.countActiveByClassId(classId, client);
      if (activeCount >= groupClass.maxStudents) {
        throw new ApiError('Class capacity exceeded', 409, 'CLASS_CAPACITY_EXCEEDED');
      }

      const bound = await this.classStudentMapper.bindStudent(
        {
          classId,
          studentProfileId,
          boundBy: actorAccountId,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1C_CLASS',
          action: 'BIND_CLASS_STUDENT',
          targetType: 'CLASS_STUDENT',
          targetId: bound.id,
          afterState: {
            classId,
            studentProfileId,
            status: bound.status,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return bound;
    });
  }

  /**
   * Removes an ACTIVE student membership from a group class.
   */
  async removeStudent(
    actorAccountId: string,
    classId: string,
    studentProfileId: string,
    traceId?: string
  ): Promise<ClassStudentRecord> {
    return this.runTx(async (client) => {
      const groupClass = await this.classMapper.findByIdForUpdate(classId, client);
      if (!groupClass) {
        throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
      }

      const removed = await this.classStudentMapper.removeStudent(
        classId,
        studentProfileId,
        actorAccountId,
        client
      );
      if (!removed) {
        throw new ApiError(
          'Active class membership not found',
          404,
          'CLASS_STUDENT_NOT_FOUND'
        );
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1C_CLASS',
          action: 'REMOVE_CLASS_STUDENT',
          targetType: 'CLASS_STUDENT',
          targetId: removed.id,
          beforeState: { status: 'ACTIVE' },
          afterState: { status: removed.status, classId, studentProfileId },
          traceId: traceId ?? null,
        },
        client
      );

      return removed;
    });
  }

  /**
   * Lists student memberships for a class, optionally filtered by status,
   * enriched with canonical nickname and age from a single batch profile lookup.
   */
  async listMembers(
    classId: string,
    statuses?: ClassStudentStatus[]
  ): Promise<ClassStudentMemberRecord[]> {
    const members = await this.classStudentMapper.listByClassId(classId, statuses);
    if (members.length === 0) {
      return [];
    }

    const uniqueStudentIds = Array.from(
      new Set(members.map((member) => member.studentProfileId))
    );
    const profiles = await this.studentProfileMapper.findByIds(uniqueStudentIds);

    return members.map((member) => {
      const profile = profiles.get(member.studentProfileId);
      return {
        ...member,
        studentNickname: profile ? profile.nickname : null,
        studentAge: profile ? profile.age : null,
        studentStatus: profile ? profile.status : null,
      };
    });
  }

  /**
   * Searches platform-wide ACTIVE or UNBOUND student binding candidates by canonical nickname prefix.
   */
  async searchBindableStudents(
    rawQuery: string
  ): Promise<{ items: ClassStudentCandidateDto[] }> {
    const parsed = SearchClassStudentCandidatesQuerySchema.safeParse({ q: rawQuery });
    if (!parsed.success) {
      throw new ApiError(
        parsed.error.issues[0]?.message || 'Validation failed',
        400,
        'VALIDATION_FAILED'
      );
    }

    const items = await this.studentProfileMapper.searchClassBindingCandidatesByNickname(
      parsed.data.q,
      10
    );
    return { items };
  }
}
