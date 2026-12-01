/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StaffStatusLogMapper } from '../../db/StaffStatusLogMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import type {
  MonitorProfileRecord,
  TeacherProfileRecord,
} from '../../types/teacherProfile.types.js';
import type { MonitorStudentDto, StaffAccountCheckPort } from '../student/student.types.js';
import { TrialStudentService } from '../student/TrialStudentService.js';
import { MonitorHandoverSchema, StaffRoleInvalidationPort } from '../teacher/teacher.types.js';

const HANDOVER_FROZEN_DAYS = 7;
const MS_PER_DAY = 86_400_000;

const FAIL_CLOSED_STAFF_ACCOUNT_CHECK: StaffAccountCheckPort = {
  async checkEmailForTrialClaim() {
    throw new ApiError('Staff account check port is not configured', 503, 'GUARD_NOT_READY');
  },
};

export interface MonitorHandoverWorkflowDeps {
  db?: DatabaseService;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  trialStudentService?: TrialStudentService;
  staffStatusLogMapper?: StaffStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  now?: () => number;
}

export interface MonitorHandoverResult {
  fromMonitor: MonitorProfileRecord;
  toMonitor: MonitorProfileRecord;
  reassignedTeacherCount: number;
  reassignedTrialStudentCount: number;
  reassignedTeachers: TeacherProfileRecord[];
  reassignedTrialStudents: MonitorStudentDto[];
}

/**
 * L5 Workflow orchestrating atomic monitor handover:
 * locks & freezes departing monitor, reassigns teachers and M1A UNBOUND trial students,
 * and records staff status + audit logs inside a single transaction.
 */
export class MonitorHandoverWorkflow {
  private readonly db?: DatabaseService;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly trialStudentService: TrialStudentService;
  private readonly staffStatusLogMapper: StaffStatusLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  private readonly now: () => number;

  constructor(deps: MonitorHandoverWorkflowDeps = {}) {
    this.db = deps.db;
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.trialStudentService =
      deps.trialStudentService ??
      new TrialStudentService({
        db: deps.db,
        staffAccountCheckPort: FAIL_CLOSED_STAFF_ACCOUNT_CHECK,
      });
    this.staffStatusLogMapper = deps.staffStatusLogMapper ?? new StaffStatusLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.staffRoleInvalidationPort = deps.staffRoleInvalidationPort;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Executes an atomic monitor handover inside a single database transaction.
   */
  async executeHandover(
    actorAccountId: string,
    fromMonitorId: string,
    toMonitorId: string,
    reason: string,
    traceId?: string
  ): Promise<MonitorHandoverResult> {
    const parsed = MonitorHandoverSchema.safeParse({ fromMonitorId, toMonitorId, reason });
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    if (parsed.data.fromMonitorId === parsed.data.toMonitorId) {
      throw new ApiError(
        'Source and target monitors must be different',
        400,
        'SAME_MONITOR_HANDOVER'
      );
    }

    const result = await this.runTx(async (client) => {
      // Lock in deterministic ID order to avoid deadlocks across concurrent handovers.
      let fromMonitor: MonitorProfileRecord | null;
      let toMonitor: MonitorProfileRecord | null;
      if (parsed.data.fromMonitorId < parsed.data.toMonitorId) {
        fromMonitor = await this.monitorProfileMapper.findByIdForUpdate(
          parsed.data.fromMonitorId,
          client
        );
        toMonitor = await this.monitorProfileMapper.findByIdForUpdate(
          parsed.data.toMonitorId,
          client
        );
      } else {
        toMonitor = await this.monitorProfileMapper.findByIdForUpdate(
          parsed.data.toMonitorId,
          client
        );
        fromMonitor = await this.monitorProfileMapper.findByIdForUpdate(
          parsed.data.fromMonitorId,
          client
        );
      }

      if (!fromMonitor || !toMonitor) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      if (fromMonitor.status !== 'ACTIVE' || toMonitor.status !== 'ACTIVE') {
        throw new ApiError(
          'Both source and target monitors must be ACTIVE for handover',
          409,
          'MONITOR_NOT_ACTIVE'
        );
      }

      const frozenAt = new Date(this.now());
      const expiresAt = new Date(frozenAt.getTime() + HANDOVER_FROZEN_DAYS * MS_PER_DAY);

      const frozenMonitor = await this.monitorProfileMapper.update(
        fromMonitor.id,
        {
          status: 'HANDOVER_FROZEN',
          handoverFrozenAt: frozenAt,
          handoverExpiresAt: expiresAt,
        },
        client
      );
      if (!frozenMonitor) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      const reassignedTeachers = await this.teacherProfileMapper.reassignTeachersToMonitor(
        fromMonitor.id,
        toMonitor.id,
        client
      );

      const reassignedTrialStudents = await this.trialStudentService.reassignTrialOwner(
        fromMonitor.id,
        toMonitor.id,
        actorAccountId,
        client,
        traceId
      );

      await this.staffStatusLogMapper.append(
        {
          entityType: 'MONITOR',
          entityId: fromMonitor.id,
          fromStatus: 'ACTIVE',
          toStatus: 'HANDOVER_FROZEN',
          triggerSource: 'MONITOR_HANDOVER',
          actorAccountId,
          reason: parsed.data.reason,
          metadata: {
            toMonitorId: toMonitor.id,
            reassignedTeacherCount: reassignedTeachers.length,
            reassignedTrialStudentCount: reassignedTrialStudents.length,
          },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'MONITOR_HANDOVER_EXECUTED',
          targetType: 'monitor_profile',
          targetId: fromMonitor.id,
          beforeState: {
            status: 'ACTIVE',
            monitorProfileId: fromMonitor.id,
          },
          afterState: {
            status: 'HANDOVER_FROZEN',
            toMonitorId: toMonitor.id,
            reassignedTeacherCount: reassignedTeachers.length,
            reassignedTrialStudentCount: reassignedTrialStudents.length,
            reason: parsed.data.reason,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return {
        fromMonitor: frozenMonitor,
        toMonitor,
        reassignedTeacherCount: reassignedTeachers.length,
        reassignedTrialStudentCount: reassignedTrialStudents.length,
        reassignedTeachers,
        reassignedTrialStudents,
      };
    });

    if (result.fromMonitor.accountId && this.staffRoleInvalidationPort) {
      await this.staffRoleInvalidationPort.invalidateAccounts([result.fromMonitor.accountId]);
    }

    return result;
  }
}
