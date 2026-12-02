/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { assertPasswordComplexity, assertValidNickname } from './dreamValidation.service.js';

function pathnameOf(url: string): string {
  const queryIndex = url.indexOf('?');
  return queryIndex >= 0 ? url.slice(0, queryIndex) : url;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Fastify preValidation hook scoped to /api/auth/v1.
 *
 * Enforces the V1.2 password complexity rule only on password-writing routes
 * (signup / change password / reset password), keeping auth-core's login path
 * length-only for backward compatibility. It also enforces the required nickname
 * contract at the API boundary so direct API clients cannot bypass it.
 */
export async function authBodyPolicyHook(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const pathname = pathnameOf(request.url);
  const body = asRecord(request.body);
  if (!body) {
    return;
  }

  if (request.method === 'POST' && pathname.endsWith('/signup')) {
    const data = asRecord(body.data);
    if (!data) {
      throw new ApiError('Nickname is required', 400, 'INVALID_NICKNAME');
    }
    data.nickname = assertValidNickname(data.nickname);
    if (typeof body.password === 'string') {
      assertPasswordComplexity(body.password);
    }
    return;
  }

  if (request.method === 'POST' && pathname.endsWith('/reset-password')) {
    if (typeof body.newPassword === 'string') {
      assertPasswordComplexity(body.newPassword);
    }
    return;
  }

  if (request.method === 'PUT' && pathname.endsWith('/user')) {
    if (typeof body.newPassword === 'string') {
      assertPasswordComplexity(body.newPassword);
    }
    const data = asRecord(body.data);
    if (data && 'nickname' in data) {
      data.nickname = assertValidNickname(data.nickname);
    }
  }
}
