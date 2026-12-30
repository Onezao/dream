/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  GroupPauseSchema,
  OneStepSubstitutionSchema,
  ParentBrowseGateService,
  ShortIdSchema,
  SubstitutionService,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  createRequireParentBrowseUnlocked,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import { SubstitutionController } from '../controllers/SubstitutionController.js';

export interface SubstitutionRouteOptions {
  substitutionService?: SubstitutionService;
  parentBrowseGateService?: ParentBrowseGateService;
}

const CandidatesQuerySchema = z.object({
  timeslotIds: z.union([
    z.string().trim().min(1),
    z.array(ShortIdSchema).min(1).max(12),
  ]),
  keyword: z.string().trim().max(80).optional(),
});

const TicketIdParamsSchema = z.object({
  id: ShortIdSchema,
});

const AssignTicketBodySchema = z.object({
  subTeacherId: ShortIdSchema,
  attribution: z.enum(['TEACHER_REASON', 'ADMIN_ADJUST']).optional(),
  reason: z.string().trim().max(200).optional(),
  confirmPostStart: z.boolean().optional(),
});

const RevokeTicketBodySchema = z.object({
  reason: z.string().trim().min(1).max(200),
  confirmPostStart: z.boolean().optional(),
});

const PendingReleaseBodySchema = z
  .object({
    timeslotId: ShortIdSchema.optional(),
    timeslotIds: z.array(ShortIdSchema).min(1).max(4).optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .refine(
    (data) => Boolean(data.timeslotId) || (Array.isArray(data.timeslotIds) && data.timeslotIds.length > 0),
    {
      message: 'Either timeslotId or timeslotIds must be provided',
    }
  )
  .refine(
    (data) => {
      const combined = [
        ...(data.timeslotId ? [data.timeslotId] : []),
        ...(data.timeslotIds ?? []),
      ];
      const uniqueCount = new Set(combined).size;
      return uniqueCount >= 1 && uniqueCount <= 4;
    },
    {
      message: 'At most 4 unique timeslotIds may be released at once',
    }
  );

export const substitutionRoutes: FastifyPluginAsync<SubstitutionRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new SubstitutionController({
    substitutionService: options?.substitutionService,
  });

  const requireParentBrowseUnlocked = createRequireParentBrowseUnlocked(
    options?.parentBrowseGateService ?? new ParentBrowseGateService()
  );
  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  server.get(
    '/substitution/candidates',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin']), requireParentBrowseUnlocked],
      schema: {
        querystring: CandidatesQuerySchema,
      },
    },
    controller.getCandidates
  );

  server.post(
    '/substitution/one-step',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: OneStepSubstitutionSchema,
      },
    },
    controller.executeOneStep
  );

  server.post(
    '/substitution/tickets/:id/assign',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        params: TicketIdParamsSchema,
        body: AssignTicketBodySchema,
      },
    },
    controller.assignTicket
  );

  server.post(
    '/substitution/tickets/:id/revoke',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        params: TicketIdParamsSchema,
        body: RevokeTicketBodySchema,
      },
    },
    controller.revokeTicket
  );

  server.post(
    '/attendance/pending-release',
    {
      preHandler: [requireRole(['parent', 'monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: PendingReleaseBodySchema,
      },
    },
    controller.releasePendingTimeslot
  );

  server.post(
    '/substitution/group-pause',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: GroupPauseSchema,
      },
    },
    controller.pauseGroupTimeslots
  );
};
