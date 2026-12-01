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
import {
  ClassDissolveResult,
  ClassLifecycleGuardPort,
  DissolveGroupClassInput,
  DissolveGroupClassSchema,
  FailClosedClassLifecycleGuardStub,
} from '../classes/classes.types.js';

export interface ClassDissolveWorkflowDeps {
  db?: DatabaseService;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  auditLogMapper?: AuditLogMapper;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
}

/**
 * L5 Workflow orchestrating atomic early dissolution of an M1C group class:
 * checks fail-closed lifecycle guard, locks class, transitions `ACTIVE -> DISSOLVED_EARLY`,
 * archives active student memberships (`CLASS_ARCHIVED_READONLY`), and appends audit logs.
 */
export class ClassDissolveWorkflow {
  private readonly db?: DatabaseService;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly classLifecycleGuardPort: ClassLifecycleGuardPort;

  constructor(deps: ClassDissolveWorkflowDeps = {}) {
    this.db = deps.db;
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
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
   * Executes atomic early dissolution of an ACTIVE group class.
   */
  async dissolveEarly(
    actorAccountId: string,
    classId: string,
    input: DissolveGroupClassInput,
    traceId?: string
  ): Promise<ClassDissolveResult> {
    const parsed = DissolveGroupClassSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    if (!this.classLifecycleGuardPort.isReady()) {
      throw new ApiError('Class lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
    }

    const data = parsed.data;

    return this.runTx(async (client) => {
      const existing = await this.classMapper.findByIdForUpdate(classId, client);
      if (!existing) {
        throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
      }

      if (existing.status !== 'ACTIVE') {
        throw new ApiError(
          'Only ACTIVE classes can be dissolved early',
          409,
          'CLASS_NOT_ACTIVE'
        );
      }

      await this.classLifecycleGuardPort.assertCanArchiveOrDissolve(classId, client);

      const dissolved = await this.classMapper.markDissolvedEarly(classId, data, client);
      if (!dissolved) {
        throw new ApiError('Failed to dissolve class early', 409, 'CLASS_NOT_ACTIVE');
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
          action: 'DISSOLVE_CLASS_EARLY',
          targetType: 'CLASS',
          targetId: classId,
          beforeState: { status: existing.status },
          afterState: {
            status: dissolved.status,
            dissolveReason: dissolved.dissolveReason,
            dissolveDisposition: dissolved.dissolveDisposition,
            dissolveRemark: dissolved.dissolveRemark,
            archivedMemberCount: archivedMembers.length,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return {
        groupClass: dissolved,
        archivedMembers,
      };
    });
  }
}
