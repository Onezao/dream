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
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import {
  ClassDissolveResult,
  ClassLifecycleGuardPort,
  DissolveGroupClassInput,
  DissolveGroupClassSchema,
  FailClosedClassLifecycleGuardStub,
} from '../classes/classes.types.js';
import { CreditDeductionService } from '../orders/CreditDeductionService.js';
import type { ScheduleHoldPort } from '../orders/ScheduleHoldPort.js';
import { ScheduleHoldService } from '../scheduling/ScheduleHoldService.js';

export interface ClassDissolveWorkflowDeps {
  db?: DatabaseService;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  courseOrderMapper?: CourseOrderMapper;
  auditLogMapper?: AuditLogMapper;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
  scheduleHoldPort?: ScheduleHoldPort;
  creditDeductionService?: CreditDeductionService;
}

/**
 * L5 Workflow orchestrating atomic early dissolution of an M1C group class:
 * checks fail-closed lifecycle guard, locks class, transitions `ACTIVE -> DISSOLVED_EARLY`,
 * archives active student memberships (`CLASS_ARCHIVED_READONLY`), cancels `PENDING_CONFIRM`
 * group orders and releases their `G-HOLD` occupancies, voids uncompleted group timeslots via
 * `CreditDeductionService.deductForGroupDissolve` (preserving `PAID` order status), and appends audit logs.
 */
export class ClassDissolveWorkflow {
  private readonly db?: DatabaseService;
  private readonly classMapper: ClassMapper;
  private readonly classStudentMapper: ClassStudentMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly classLifecycleGuardPort: ClassLifecycleGuardPort;
  private readonly scheduleHoldPort: ScheduleHoldPort;
  private readonly creditDeductionService: CreditDeductionService;

  constructor(deps: ClassDissolveWorkflowDeps = {}) {
    this.db = deps.db;
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.classStudentMapper = deps.classStudentMapper ?? new ClassStudentMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.classLifecycleGuardPort =
      deps.classLifecycleGuardPort ?? new FailClosedClassLifecycleGuardStub();
    this.scheduleHoldPort = deps.scheduleHoldPort ?? new ScheduleHoldService({ db: deps.db });
    this.creditDeductionService =
      deps.creditDeductionService ?? new CreditDeductionService({ db: deps.db });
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

      const dissolved = await this.classMapper.markDissolvedEarly(classId, data, client);
      if (!dissolved) {
        throw new ApiError('Failed to dissolve class early', 409, 'CLASS_NOT_ACTIVE');
      }

      const archivedMembers = await this.classStudentMapper.archiveActiveMembersByClass(
        classId,
        actorAccountId,
        client
      );

      const cancelledPendingOrders = await this.courseOrderMapper.cancelPendingGroupByClass(
        classId,
        'CLASS_DISSOLVE',
        client
      );
      let releasedHoldCount = 0;
      for (const order of cancelledPendingOrders) {
        releasedHoldCount += await this.scheduleHoldPort.releaseHolds(
          client,
          order.id,
          'CLASS_DISSOLVE'
        );
      }

      const deduction = await this.creditDeductionService.deductForGroupDissolve(client, {
        classId,
        sourceTag:
          data.dissolveDisposition === 'TRANSFER_NEW_CLASS'
            ? 'DISSOLVE_CARRYOVER'
            : 'DISSOLVE_REFUND',
        financeRemark: data.dissolveRemark,
        operatorAccountId: actorAccountId,
        traceId,
      });

      await this.classLifecycleGuardPort.assertCanArchiveOrDissolve(classId, client);

      const cancelledPendingOrderIds = cancelledPendingOrders.map((o) => o.id);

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
            cancelledPendingOrderIds,
            releasedHoldCount,
            deductionId: deduction?.id ?? null,
            futureScheduledCount: deduction?.futureScheduledCount ?? 0,
            unscheduledCount: deduction?.unscheduledCount ?? 0,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return {
        groupClass: dissolved,
        archivedMembers,
        cancelledPendingOrderIds,
        releasedHoldCount,
        deductionId: deduction?.id ?? null,
        futureScheduledCount: deduction?.futureScheduledCount ?? 0,
        unscheduledCount: deduction?.unscheduledCount ?? 0,
      };
    });
  }
}
