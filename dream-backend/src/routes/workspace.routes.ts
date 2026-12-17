/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AdminOpsTodosQuerySchema,
  EntityDisplayCacheService,
  MonitorOpsTodosQuerySchema,
  type OpsCapsulePort,
  type OpsTodoAggregatePort,
  ParentAssetsQuerySchema,
  type ParentHomeFeedPort,
  ParentHomeFeedQuerySchema,
  SystemConfigService,
  type TeacherDashboardPort,
  TeacherDashboardQuerySchema,
  WorkspaceHomeService,
} from '@topeetop/dream-core';
import { authenticateAndResolveProfile, requireRole } from '../middlewares/auth.middleware.js';
import { WorkspaceController } from '../controllers/WorkspaceController.js';

export interface WorkspaceRouteOptions {
  workspaceHomeService?: WorkspaceHomeService;
  systemConfigService?: SystemConfigService;
  parentHomeFeedPort?: ParentHomeFeedPort;
  teacherDashboardPort?: TeacherDashboardPort;
  opsCapsulePort?: OpsCapsulePort;
  opsTodoAggregatePort?: OpsTodoAggregatePort;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

export const workspaceRoutes: FastifyPluginAsync<WorkspaceRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new WorkspaceController({
    workspaceHomeService: options?.workspaceHomeService,
    systemConfigService: options?.systemConfigService,
    parentHomeFeedPort: options?.parentHomeFeedPort,
    teacherDashboardPort: options?.teacherDashboardPort,
    opsCapsulePort: options?.opsCapsulePort,
    opsTodoAggregatePort: options?.opsTodoAggregatePort,
    entityDisplayCacheService: options?.entityDisplayCacheService,
  });
  const server = fastify.withTypeProvider<ZodTypeProvider>();

  // 1. Public policy summary (no auth required)
  server.get('/policies/current', controller.getCurrentPolicies);

  // 2. Authenticated teaching cycle (admin receives anchorMonday)
  server.get(
    '/me/teaching-cycle',
    {
      preHandler: [authenticateAndResolveProfile],
    },
    controller.getTeachingCycle
  );

  // 3. Parent home feed (also accessible by monitor/admin for view switching)
  server.get(
    '/parent/home-feed',
    {
      preHandler: [authenticateAndResolveProfile, requireRole(['parent', 'monitor', 'admin'])],
      schema: {
        querystring: ParentHomeFeedQuerySchema,
      },
    },
    controller.getParentHomeFeed
  );

  // 4. Parent assets & bills (also accessible by monitor/admin for view switching)
  server.get(
    '/parent/assets-and-bills',
    {
      preHandler: [authenticateAndResolveProfile, requireRole(['parent', 'monitor', 'admin'])],
      schema: {
        querystring: ParentAssetsQuerySchema,
      },
    },
    controller.getParentAssetsAndBills
  );

  // 5. Teacher home dashboard
  server.get(
    '/teacher/home-dashboard',
    {
      preHandler: [authenticateAndResolveProfile, requireRole('teacher')],
      schema: {
        querystring: TeacherDashboardQuerySchema,
      },
    },
    controller.getTeacherHomeDashboard
  );

  // 6. Monitor home capsule
  server.get(
    '/monitor/home-capsule',
    {
      preHandler: [authenticateAndResolveProfile, requireRole('monitor')],
    },
    controller.getMonitorHomeCapsule
  );

  // 7. Admin home capsule
  server.get(
    '/admin/home-capsule',
    {
      preHandler: [authenticateAndResolveProfile, requireRole('admin')],
    },
    controller.getAdminHomeCapsule
  );

  // 8. Monitor Tab 3 ops todos
  server.get(
    '/monitor/ops-todos',
    {
      preHandler: [authenticateAndResolveProfile, requireRole('monitor')],
      schema: {
        querystring: MonitorOpsTodosQuerySchema,
      },
    },
    controller.getMonitorOpsTodos
  );

  // 9. Admin Tab 3 ops todos
  server.get(
    '/admin/ops-todos',
    {
      preHandler: [authenticateAndResolveProfile, requireRole('admin')],
      schema: {
        querystring: AdminOpsTodosQuerySchema,
      },
    },
    controller.getAdminOpsTodos
  );
};
