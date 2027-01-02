/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AuthAccountPort,
  AuthSignupPort,
  CreateInviteLinkSchema,
  InviteLinkService,
  InviteRegistrationOrchestrator,
  ListInviteLinksQuerySchema,
  RegisterWithInviteSchema,
  StaffRoleInvalidationPort,
  UpdateInviteNoteSchema,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import {
  InviteController,
  type InviteRateLimitCache,
} from '../controllers/invite.controller.js';

export interface InviteRouteOptions {
  inviteLinkService?: InviteLinkService;
  inviteRegistrationOrchestrator?: InviteRegistrationOrchestrator;
  authAccountPort?: AuthAccountPort;
  authSignupPort?: AuthSignupPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  rateLimitCache?: InviteRateLimitCache;
}

const TokenParamsSchema = z.object({
  token: z.string().trim().min(1).max(64),
});

const InviteIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(32),
});

export const inviteRoutes: FastifyPluginAsync<InviteRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const decoratedAuthSignupPort =
    options?.authSignupPort ??
    ((fastify as unknown as { inviteAuthSignupPort?: AuthSignupPort }).inviteAuthSignupPort);

  const controller = new InviteController({
    inviteLinkService: options?.inviteLinkService,
    inviteRegistrationOrchestrator: options?.inviteRegistrationOrchestrator,
    authAccountPort: options?.authAccountPort,
    authSignupPort: decoratedAuthSignupPort,
    staffRoleInvalidationPort: options?.staffRoleInvalidationPort,
    rateLimitCache: options?.rateLimitCache,
  });

  const server = fastify.withTypeProvider<ZodTypeProvider>();

  // ==========================================
  // Public Invite Routes (No JWT, IP Rate-Limited)
  // ==========================================

  server.get(
    '/public/invites/:token',
    {
      schema: { params: TokenParamsSchema },
    },
    controller.inspectInvitePublic
  );

  server.post(
    '/public/invites/:token/register',
    {
      schema: { params: TokenParamsSchema, body: RegisterWithInviteSchema },
    },
    controller.registerWithInvite
  );

  // ==========================================
  // Staff Invite Management Routes (Admin / Monitor)
  // ==========================================

  await server.register(async (staffScope) => {
    const typedStaff = staffScope.withTypeProvider<ZodTypeProvider>();
    typedStaff.addHook('preHandler', authenticateAndResolveProfile);

    typedStaff.get(
      '/staff/invites',
      {
        preHandler: [requireRole(['admin', 'monitor'])],
        schema: { querystring: ListInviteLinksQuerySchema },
      },
      controller.listInvites
    );

    typedStaff.post(
      '/staff/invites',
      {
        preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
        schema: { body: CreateInviteLinkSchema },
      },
      controller.createInvite
    );

    typedStaff.patch(
      '/staff/invites/:id/note',
      {
        preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
        schema: { params: InviteIdParamsSchema, body: UpdateInviteNoteSchema },
      },
      controller.updateInviteNote
    );

    typedStaff.post(
      '/staff/invites/:id/revoke',
      {
        preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
        schema: { params: InviteIdParamsSchema },
      },
      controller.revokeInvite
    );
  });
};
