/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError } from '@topeetop/shared-core';
import {
  EntityDisplayCacheService,
  MonitorProfileMapper,
  ReportMetricFactMapper,
  ReportPeriodMapper,
  ReportQueryService,
  ReportSourceMapper,
  SystemConfigService,
  reportPeriodsListQuerySchema,
  reportQuerySchema,
  type ReportActorContext,
  type ReportEntityDisplayPort,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export type ReportsWorkspaceRole = 'ADMIN' | 'MONITOR' | 'TEACHER';

export interface ReportsControllerDeps {
  reportQueryService?: ReportQueryService;
  reportSourceMapper?: ReportSourceMapper;
  reportPeriodMapper?: ReportPeriodMapper;
  reportFactMapper?: ReportMetricFactMapper;
  systemConfigService?: SystemConfigService;
  entityDisplayCacheService?: EntityDisplayCacheService;
  monitorProfileMapper?: MonitorProfileMapper;
  displayPort?: ReportEntityDisplayPort;
}

function parseQueryOrThrow<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  rawQuery: unknown
): T {
  const result = schema.safeParse(rawQuery ?? {});
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const detail = firstIssue
      ? `${firstIssue.path.join('.') || 'query'}: ${firstIssue.message}`
      : 'Invalid query parameters';
    throw new ApiError(detail, 400, 'VALIDATION_FAILED');
  }
  return result.data;
}

export function createEntityDisplayAdapter(
  cacheService: EntityDisplayCacheService,
  monitorProfileMapper: MonitorProfileMapper
): ReportEntityDisplayPort {
  return {
    async resolveStudentNames(ids: string[]): Promise<Map<string, string>> {
      const projections = await cacheService.getStudentDisplayByIds(ids);
      const names = new Map<string, string>();
      for (const [id, entry] of projections.entries()) {
        names.set(id, entry.canonicalEnglishName);
      }
      return names;
    },
    async resolveTeacherNames(ids: string[]): Promise<Map<string, string>> {
      const projections = await cacheService.getTeacherDisplayByIds(ids);
      const names = new Map<string, string>();
      for (const [id, entry] of projections.entries()) {
        names.set(id, entry.displayName);
      }
      return names;
    },
    async resolveClassNames(ids: string[]): Promise<Map<string, string>> {
      const projections = await cacheService.getClassDisplayByIds(ids);
      const names = new Map<string, string>();
      for (const [id, entry] of projections.entries()) {
        names.set(id, entry.className);
      }
      return names;
    },
    async resolveMonitorDisplayByAccountIds(
      accountIds: string[]
    ): Promise<Map<string, { displayName: string; isMonitor: boolean }>> {
      const result = new Map<string, { displayName: string; isMonitor: boolean }>();
      if (accountIds.length === 0) {
        return result;
      }
      try {
        const requestedSet = new Set(accountIds);
        const monitors = await monitorProfileMapper.listAll();
        for (const monitor of monitors) {
          if (requestedSet.has(monitor.accountId) && !monitor.isPlatformDirect) {
            result.set(monitor.accountId, {
              displayName: monitor.displayName,
              isMonitor: true,
            });
          }
        }
      } catch {
        return result;
      }
      return result;
    },
  };
}

/**
 * Read-only HTTP controller for Operations Reports (`/api/dream/v1/{admin|monitor|teacher}/reports*`).
 * Enforces strict server-side actor resolution and delegates all queries to `ReportQueryService`.
 */
export class ReportsController {
  private readonly injectedQueryService?: ReportQueryService;
  private readonly reportSourceMapper: ReportSourceMapper;
  private readonly reportPeriodMapper: ReportPeriodMapper;
  private readonly reportFactMapper: ReportMetricFactMapper;
  private readonly systemConfigService: SystemConfigService;
  private readonly displayPort: ReportEntityDisplayPort;

  constructor(deps: ReportsControllerDeps = {}) {
    this.injectedQueryService = deps.reportQueryService;
    this.reportSourceMapper = deps.reportSourceMapper ?? new ReportSourceMapper();
    this.reportPeriodMapper = deps.reportPeriodMapper ?? new ReportPeriodMapper();
    this.reportFactMapper = deps.reportFactMapper ?? new ReportMetricFactMapper();
    this.systemConfigService = deps.systemConfigService ?? new SystemConfigService();
    this.displayPort =
      deps.displayPort ??
      createEntityDisplayAdapter(
        deps.entityDisplayCacheService ?? new EntityDisplayCacheService(),
        deps.monitorProfileMapper ?? new MonitorProfileMapper()
      );
  }

  private resolveActor(
    request: FastifyRequest,
    workspaceRole: ReportsWorkspaceRole
  ): ReportActorContext {
    const user = request.user as AuthUser | undefined;
    const accountId = request.identity?.accountId ?? user?.id;
    if (!accountId) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }

    if (workspaceRole === 'ADMIN') {
      const isPermanentPrimaryAdmin = request.identity?.adminAccount?.isPermanentPrimary === true;
      return {
        role: isPermanentPrimaryAdmin ? 'PRIMARY_ADMIN' : 'ADMIN',
        accountId,
      };
    }

    if (workspaceRole === 'MONITOR') {
      return {
        role: 'MONITOR',
        accountId,
      };
    }

    const teacherProfileId = request.identity?.teacherProfile?.id;
    return {
      role: 'TEACHER',
      accountId,
      teacherProfileId,
    };
  }

  private async resolveAnchorMonday(): Promise<string | undefined> {
    try {
      return await this.systemConfigService.getGlobalCycleAnchorMonday();
    } catch {
      return undefined;
    }
  }

  private async getQueryService(): Promise<ReportQueryService> {
    if (this.injectedQueryService) {
      return this.injectedQueryService;
    }
    const anchorMonday = await this.resolveAnchorMonday();
    return new ReportQueryService(
      this.reportSourceMapper,
      this.reportPeriodMapper,
      this.reportFactMapper,
      this.displayPort,
      anchorMonday ? { anchorMonday } : {}
    );
  }

  async listPeriods(
    request: FastifyRequest,
    reply: FastifyReply,
    workspaceRole: ReportsWorkspaceRole
  ): Promise<void> {
    const actor = this.resolveActor(request, workspaceRole);
    const query = parseQueryOrThrow(reportPeriodsListQuerySchema, request.query);
    const service = await this.getQueryService();
    const data = await service.listPeriods(query, actor);
    reply.status(200).send(data);
  }

  async getReport(
    request: FastifyRequest,
    reply: FastifyReply,
    workspaceRole: ReportsWorkspaceRole
  ): Promise<void> {
    const actor = this.resolveActor(request, workspaceRole);
    const query = parseQueryOrThrow(reportQuerySchema, request.query);
    const service = await this.getQueryService();
    const data = await service.getReport(query, actor);
    reply.status(200).send(data);
  }
}
