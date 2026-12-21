/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import {
  EntityDisplayCacheService,
  ReportMetricFactMapper,
  ReportPeriodMapper,
  ReportQueryService,
  ReportSourceMapper,
  SystemConfigService,
  type ReportEntityDisplayPort,
} from '@topeetop/dream-core';
import { authenticateAndResolveProfile, requireRole } from '../middlewares/auth.middleware.js';
import { ReportsController } from '../controllers/ReportsController.js';

export interface ReportsRouteOptions {
  reportQueryService?: ReportQueryService;
  reportSourceMapper?: ReportSourceMapper;
  reportPeriodMapper?: ReportPeriodMapper;
  reportFactMapper?: ReportMetricFactMapper;
  systemConfigService?: SystemConfigService;
  entityDisplayCacheService?: EntityDisplayCacheService;
  displayPort?: ReportEntityDisplayPort;
}

/**
 * Read-only Operations Reports routes for Admin, Monitor, and Teacher workspaces.
 * Physically excludes parent routes and any mutating endpoints.
 */
export const reportsRoutes: FastifyPluginAsync<ReportsRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new ReportsController({
    reportQueryService: options?.reportQueryService,
    reportSourceMapper: options?.reportSourceMapper,
    reportPeriodMapper: options?.reportPeriodMapper,
    reportFactMapper: options?.reportFactMapper,
    systemConfigService: options?.systemConfigService,
    entityDisplayCacheService: options?.entityDisplayCacheService,
    displayPort: options?.displayPort,
  });

  fastify.addHook('preHandler', authenticateAndResolveProfile);

  // Admin workspace
  fastify.get(
    '/admin/reports/periods',
    {
      preHandler: [requireRole('admin')],
    },
    async (request, reply) => controller.listPeriods(request, reply, 'ADMIN')
  );

  fastify.get(
    '/admin/reports',
    {
      preHandler: [requireRole('admin')],
    },
    async (request, reply) => controller.getReport(request, reply, 'ADMIN')
  );

  // Monitor workspace
  fastify.get(
    '/monitor/reports/periods',
    {
      preHandler: [requireRole('monitor')],
    },
    async (request, reply) => controller.listPeriods(request, reply, 'MONITOR')
  );

  fastify.get(
    '/monitor/reports',
    {
      preHandler: [requireRole('monitor')],
    },
    async (request, reply) => controller.getReport(request, reply, 'MONITOR')
  );

  // Teacher workspace
  fastify.get(
    '/teacher/reports/periods',
    {
      preHandler: [requireRole('teacher')],
    },
    async (request, reply) => controller.listPeriods(request, reply, 'TEACHER')
  );

  fastify.get(
    '/teacher/reports',
    {
      preHandler: [requireRole('teacher')],
    },
    async (request, reply) => controller.getReport(request, reply, 'TEACHER')
  );
};
