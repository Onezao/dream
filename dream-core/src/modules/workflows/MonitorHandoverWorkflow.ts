/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StaffStatusLogMapper } from '../../db/StaffStatusLogMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import type { GroupClassRecord } from '../../types/classCourseware.types.js';
import type {
  MonitorProfileRecord,
  TeacherProfileRecord,
} from '../../types/teacherProfile.types.js';
import type { MonitorStudentDto, StaffAccountCheckPort } from '../student/student.types.js';
import { TrialStudentService } from '../student/TrialStudentService.js';
import { MonitorHandoverSchema, StaffRoleInvalidationPort } from '../teacher/teacher.types.js';

const HANDOVER_FROZEN_DAYS = 7;
const MS_PER_DAY = 86_400_000;
const STAFF_STATUS_LOG_REASON_MAX_LENGTH = 200;

function truncateStatusLogReason(reason: string | undefined): string | null {
  if (!reason) {
    return null;
  }
  return reason.slice(0, STAFF_STATUS_LOG_REASON_MAX_LENGTH);
}

const FAIL_CLOSED_STAFF_ACCOUNT_CHECK: StaffAccountCheckPort = {
  async checkEmailForTrialClaim() {
    throw new ApiError('Staff account check port is not configured', 503, 'GUARD_NOT_READY');
  },
};

export interface MonitorHandoverWorkflowDeps {
  db?: DatabaseService;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  classMapper?: ClassMapper;
  courseOrderMapper?: CourseOrderMapper;
  trialStudentService?: TrialStudentService;
  staffStatusLogMapper?: StaffStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  now?: () => number;
}

export interface ReassignedClassSummary {
  id: string;
  name: string;
}

export interface MonitorHandoverResult {
  fromMonitor: MonitorProfileRecord;
  toMonitor: MonitorProfileRecord;
  reassignedTeacherCount: number;
  reassignedTrialStudentCount: number;
  reassignedClassCount: number;
  reassignedTeachers: TeacherProfileRecord[];
  reassignedTrialStudents: MonitorStudentDto[];
  reassignedClasses: ReassignedClassSummary[];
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
  private readonly classMapper: ClassMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly trialStudentService: TrialStudentService;
  private readonly staffStatusLogMapper: StaffStatusLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  private readonly now: () => number;

  constructor(deps: MonitorHandoverWorkflowDeps = {}) {
    this.db = deps.db;
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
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

      if (fromMonitor.isPlatformDirect === true) {
        throw new ApiError(
          'Platform direct monitor profile is protected and cannot be frozen or handed over',
          409,
          'MONITOR_PLATFORM_DIRECT_PROTECTED'
        );
      }

      const sourceIsHandoverEligible =
        fromMonitor.status === 'ACTIVE' || fromMonitor.status === 'HANDOVER_FROZEN';
      if (!sourceIsHandoverEligible || toMonitor.status !== 'ACTIVE') {
        throw new ApiError(
          'Source monitor must be ACTIVE or HANDOVER_FROZEN and target monitor must be ACTIVE for handover',
          409,
          'MONITOR_NOT_ACTIVE'
        );
      }

      // Collect and lock the source monitor's active classes before mutating the monitor row.
      const activeClasses: GroupClassRecord[] =
        await this.classMapper.listActiveByMonitorForUpdate(fromMonitor.id, client);

      const blockedClasses: Array<{
        classId: string;
        className: string;
        pendingOrderCount: number;
      }> = [];
      for (const groupClass of activeClasses) {
        const pendingOrderCount = await this.courseOrderMapper.countPendingGroupByClass(
          groupClass.id,
          client
        );
        if (pendingOrderCount > 0) {
          blockedClasses.push({
            classId: groupClass.id,
            className: groupClass.name,
            pendingOrderCount,
          });
        }
      }
      if (blockedClasses.length > 0) {
        throw new ApiError(
          'Classes with pending orders must be settled before handover',
          409,
          'MONITOR_HANDOVER_CLASS_HAS_PENDING_ORDERS',
          { blockedClasses }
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

      // Only the classes locked above are migrated. A class inserted after the lock keeps
      // the frozen source monitor and is intentionally not reassigned.
      const reassignedClassRecords = await this.classMapper.reassignActiveClassesToMonitor(
        fromMonitor.id,
        toMonitor.id,
        activeClasses.map((groupClass) => groupClass.id),
        client
      );
      const reassignedClasses: ReassignedClassSummary[] = reassignedClassRecords.map(
        (groupClass) => ({
          id: groupClass.id,
          name: groupClass.name,
        })
      );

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
          fromStatus: fromMonitor.status,
          toStatus: 'HANDOVER_FROZEN',
          triggerSource: 'MONITOR_HANDOVER',
          actorAccountId,
          reason: truncateStatusLogReason(parsed.data.reason),
          metadata: {
            toMonitorId: toMonitor.id,
            reassignedTeacherCount: reassignedTeachers.length,
            reassignedTrialStudentCount: reassignedTrialStudents.length,
            reassignedClassCount: reassignedClasses.length,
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
            status: fromMonitor.status,
            monitorProfileId: fromMonitor.id,
          },
          afterState: {
            status: 'HANDOVER_FROZEN',
            toMonitorId: toMonitor.id,
            reassignedTeacherCount: reassignedTeachers.length,
            reassignedTrialStudentCount: reassignedTrialStudents.length,
            reassignedClassCount: reassignedClasses.length,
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
        reassignedClassCount: reassignedClasses.length,
        reassignedTeachers,
        reassignedTrialStudents,
        reassignedClasses,
      };
    });

    if (result.fromMonitor.accountId && this.staffRoleInvalidationPort) {
      await this.staffRoleInvalidationPort.invalidateAccounts([result.fromMonitor.accountId]);
    }

    return result;
  }

  /**
   * Cancels a pending handover by unfreezing a HANDOVER_FROZEN monitor.
   *
   * Assets already reassigned by the handover are intentionally not reverted: there is no
   * reliable provenance to distinguish handover moves from later admin reassignments, so
   * reverting could clobber legitimate changes. This ruling is recorded in the audit metadata.
   */
  async cancelHandover(
    actorAccountId: string,
    monitorId: string,
    reason?: string,
    traceId?: string
  ): Promise<MonitorProfileRecord> {
    const result = await this.runTx(async (client) => {
      const monitor = await this.monitorProfileMapper.findByIdForUpdate(monitorId, client);
      if (!monitor) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }
      if (monitor.status !== 'HANDOVER_FROZEN') {
        throw new ApiError(
          'Monitor is not in a frozen handover state',
          409,
          'MONITOR_NOT_FROZEN'
        );
      }

      const unfrozen = await this.monitorProfileMapper.update(
        monitor.id,
        {
          status: 'ACTIVE',
          handoverFrozenAt: null,
          handoverExpiresAt: null,
        },
        client
      );
      if (!unfrozen) {
        throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
      }

      await this.staffStatusLogMapper.append(
        {
          entityType: 'MONITOR',
          entityId: monitor.id,
          fromStatus: 'HANDOVER_FROZEN',
          toStatus: 'ACTIVE',
          triggerSource: 'MONITOR_HANDOVER_CANCELLED',
          actorAccountId,
          reason: truncateStatusLogReason(reason),
          metadata: {
            assetsReverted: false,
          },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'MONITOR_HANDOVER_CANCELLED',
          targetType: 'monitor_profile',
          targetId: monitor.id,
          beforeState: {
            status: 'HANDOVER_FROZEN',
            handoverFrozenAt: monitor.handoverFrozenAt,
            handoverExpiresAt: monitor.handoverExpiresAt,
          },
          afterState: {
            status: 'ACTIVE',
            reason: reason ?? null,
            assetsReverted: false,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return unfrozen;
    });

    if (result.accountId && this.staffRoleInvalidationPort) {
      await this.staffRoleInvalidationPort.invalidateAccounts([result.accountId]);
    }

    return result;
  }
}
