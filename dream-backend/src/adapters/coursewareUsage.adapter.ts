/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  LearningProgressMapper,
  type CoursewareUsagePort,
} from '@topeetop/dream-core';

export interface CoursewareUsageAdapterDeps {
  db?: DatabaseService;
  learningProgressMapper?: LearningProgressMapper;
}

/**
 * Real read-only `CoursewareUsagePort` replacing `FailClosedCoursewareUsageStub`.
 *
 * `dream.learning_progress` is authoritative for both ACTIVE and REMOVED bindings, because a
 * removed binding still proves the courseware/level was referenced. When a level ID is supplied
 * the check is level-precise; otherwise it matches any binding on the courseware.
 *
 * Historical audit-log references are intentionally not consulted: `dream.audit_logs` stores a
 * generic JSON payload without a foreign-keyed courseware/level reference, so treating any audit
 * row as usage would create false positives.
 */
export class CoursewareUsageAdapter implements CoursewareUsagePort {
  private readonly learningProgressMapper: LearningProgressMapper;

  constructor(deps: CoursewareUsageAdapterDeps = {}) {
    this.learningProgressMapper =
      deps.learningProgressMapper ?? new LearningProgressMapper(deps.db);
  }

  isReady(): boolean {
    return true;
  }

  async isCoursewareOrLevelInUse(
    coursewareId: string,
    levelId?: string,
    client?: PoolClient
  ): Promise<boolean> {
    if (levelId) {
      return this.learningProgressMapper.existsAnyByLevelId(levelId, client);
    }
    return this.learningProgressMapper.existsAnyByCoursewareId(coursewareId, client);
  }
}
