/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import {
  ClassMapper,
  StudentProfileMapper,
  TeacherProfileMapper,
  type ClassOwnershipInfo,
  type ClassOwnershipQueryPort,
  type StudentOwnershipInfo,
  type StudentOwnershipQueryPort,
  type TeacherOwnershipInfo,
  type TeacherOwnershipQueryPort,
} from '@topeetop/dream-core';

export interface AttendanceOwnershipAdapterDeps {
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  classMapper?: ClassMapper;
  studentProfileMapper?: StudentProfileMapper;
}

/**
 * Infrastructure adapter resolving the ownership anchors required by M3
 * attendance/leave workflows (teacher, class, student profile). Zero SQL.
 */
export class AttendanceOwnershipAdapter
  implements TeacherOwnershipQueryPort, ClassOwnershipQueryPort, StudentOwnershipQueryPort
{
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly studentProfileMapper: StudentProfileMapper;

  constructor(deps: AttendanceOwnershipAdapterDeps = {}) {
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
  }

  async getTeacherOwnership(
    teacherId: string,
    client?: PoolClient
  ): Promise<TeacherOwnershipInfo> {
    const teacher = await this.teacherProfileMapper.findById(teacherId, client);
    if (!teacher) {
      throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
    }
    return {
      teacherId: teacher.id,
      monitorProfileId: teacher.monitorProfileId,
      status: teacher.status,
      resignationDate: teacher.resignationDate,
      displayName: teacher.displayName,
    };
  }

  async getClassOwnership(classId: string, client?: PoolClient): Promise<ClassOwnershipInfo> {
    const cls = await this.classMapper.findById(classId, client);
    if (!cls) {
      throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
    }
    return {
      classId: cls.id,
      monitorProfileId: cls.monitorProfileId,
      name: cls.name,
    };
  }

  async getStudentOwnership(
    studentProfileId: string,
    client?: PoolClient
  ): Promise<StudentOwnershipInfo> {
    const student = await this.studentProfileMapper.findById(studentProfileId, client);
    if (!student) {
      throw new ApiError('Student profile not found', 404, 'STUDENT_NOT_FOUND');
    }
    return {
      studentProfileId: student.id,
      accountId: student.accountId ?? '',
      monitorProfileId: student.trialOwnerMonitorId,
      displayName: student.englishName,
    };
  }
}
