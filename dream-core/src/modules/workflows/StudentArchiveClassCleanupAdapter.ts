/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import { ClassStudentMapper } from '../../db/ClassStudentMapper.js';
import type { StudentArchivePropagationPort } from '../student/student.types.js';

export interface StudentArchiveClassCleanupAdapterDeps {
  db?: DatabaseService;
  classStudentMapper?: ClassStudentMapper;
}

/**
 * L5 cross-module adapter (M1A -> M1C) propagating student archive or soft-delete
 * events to remove ACTIVE group-class memberships atomically inside the caller's tx.
 */
export class StudentArchiveClassCleanupAdapter implements StudentArchivePropagationPort {
  private readonly classStudentMapper: ClassStudentMapper;

  constructor(deps: StudentArchiveClassCleanupAdapterDeps = {}) {
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
  }

  async onStudentArchivedOrDeleted(
    studentProfileId: string,
    actorAccountId: string,
    client: PoolClient
  ): Promise<void> {
    await this.classStudentMapper.removeActiveMembershipsByStudent(
      studentProfileId,
      actorAccountId,
      client
    );
  }
}
