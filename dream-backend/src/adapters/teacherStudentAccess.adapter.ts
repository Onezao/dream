/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  ClassStudentMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  type TeacherStudentAccessPort,
} from '@topeetop/dream-core';

export interface TeacherStudentAccessAdapterDeps {
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  timeslotMapper?: TimeslotMapper;
  classStudentMapper?: ClassStudentMapper;
}

/**
 * Real read-only `TeacherStudentAccessPort` backed by M2 timeslots and M1C class memberships.
 *
 * A teacher may read a student profile only when the teacher profile exists, is not deleted,
 * is not RESIGNED, and either:
 * - has a non-CANCELLED 1v1 lesson with the student as assigned or actual student (original or
 *   current teacher, so substitute and historical lessons count); or
 * - the student is an ACTIVE member of an ACTIVE, non-deleted group class owned by the teacher.
 *
 * All checks are pushed down to the mappers, so a class roster is never loaded member by member.
 */
export class TeacherStudentAccessAdapter implements TeacherStudentAccessPort {
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly classStudentMapper: ClassStudentMapper;

  constructor(deps: TeacherStudentAccessAdapterDeps = {}) {
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
  }

  async hasActiveStudentAccess(
    teacherAccountId: string,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const teacher = await this.teacherProfileMapper.findByAccountId(teacherAccountId, client);
    if (!teacher || teacher.status === 'RESIGNED') {
      return false;
    }

    // Sequential queries share the caller's transaction client safely.
    if (
      await this.timeslotMapper.hasActiveStudentAccessForTeacher(
        teacher.id,
        studentProfileId,
        client
      )
    ) {
      return true;
    }

    return this.classStudentMapper.hasActiveMembershipUnderTeacher(
      studentProfileId,
      teacher.id,
      client
    );
  }
}
