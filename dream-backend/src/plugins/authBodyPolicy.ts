/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { assertPasswordComplexity, assertValidNickname } from './dreamValidation.service.js';

export interface AuthBodyPolicyCache {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string, ttlSeconds?: number): Promise<unknown>;
}

export interface AuthBodyPolicyDeps {
  captchaProvider?: { verify(token: string, text: string): boolean };
  cache?: AuthBodyPolicyCache;
  systemConfigService?: { getConfigs(): Promise<Record<string, string | undefined>> };
  authAccountPort?: { findByEmail(email: string): Promise<{ id: string } | null> };
  inviteLinkMapper?: { findByToken(token: string): Promise<{ status: string } | null> };
}

function pathnameOf(url: string): string {
  const queryIndex = url.indexOf('?');
  return queryIndex >= 0 ? url.slice(0, queryIndex) : url;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hashCaptchaId(captchaId: string): string {
  return crypto.createHash('sha256').update(captchaId).digest('hex');
}

async function enforceSignupSendCodePolicy(
  body: Record<string, unknown>,
  deps: AuthBodyPolicyDeps
): Promise<void> {
  // 1. Check global.allow_register (only allow bypass with a valid UNUSED inviteToken)
  if (deps.systemConfigService) {
    const configs = await deps.systemConfigService.getConfigs();
    if (configs['global.allow_register'] === 'false') {
      const inviteToken = typeof body.inviteToken === 'string' ? body.inviteToken.trim() : '';
      if (!inviteToken || !deps.inviteLinkMapper) {
        throw new ApiError('Registration is currently disabled', 403, 'REGISTRATION_DISABLED');
      }
      const invite = await deps.inviteLinkMapper.findByToken(inviteToken);
      if (!invite || invite.status !== 'UNUSED') {
        throw new ApiError('Registration is currently disabled', 403, 'REGISTRATION_DISABLED');
      }
    }
  }

  // 2. Mandatory captcha verification with 65s anti-replay cache key
  const captchaId = typeof body.captchaId === 'string' ? body.captchaId.trim() : '';
  const captchaText = typeof body.captchaText === 'string' ? body.captchaText.trim() : '';
  if (!captchaId || !captchaText) {
    throw new ApiError('Captcha is required', 400, 'CAPTCHA_REQUIRED');
  }

  const usedKey = `captcha_used:${hashCaptchaId(captchaId)}`;
  if (deps.cache) {
    const alreadyUsed = await deps.cache.get(usedKey);
    if (alreadyUsed) {
      throw new ApiError('Invalid captcha', 400, 'INVALID_CAPTCHA');
    }
  }

  if (deps.captchaProvider && !deps.captchaProvider.verify(captchaId, captchaText)) {
    throw new ApiError('Invalid captcha', 400, 'INVALID_CAPTCHA');
  }

  if (deps.cache) {
    await deps.cache.set(usedKey, '1', 65);
  }

  // Strip captcha fields so downstream VerificationCodeController does not double-verify
  delete body.captchaId;
  delete body.captchaText;

  // 3. Block already-registered emails before sending any verification code
  const receiver = typeof body.receiver === 'string' ? body.receiver.trim().toLowerCase() : '';
  if (receiver && deps.authAccountPort) {
    const existing = await deps.authAccountPort.findByEmail(receiver);
    if (existing) {
      throw new ApiError('Email already registered', 409, 'EMAIL_ALREADY_EXISTS');
    }
  }
}

/**
 * Factory creating a Fastify preValidation hook scoped to /api/auth/v1.
 *
 * Enforces:
 * - signup /send-code mandatory captcha + 65s anti-replay + occupied email block + invite exemption
 * - V1.2 password complexity on password-writing routes
 * - required nickname contract on signup / profile update
 */
export function createAuthBodyPolicyHook(deps: AuthBodyPolicyDeps = {}) {
  return async function authBodyPolicyHookWithDeps(
    request: FastifyRequest,
    _reply: FastifyReply
  ): Promise<void> {
    const pathname = pathnameOf(request.url);
    const body = asRecord(request.body);
    if (!body) {
      return;
    }

    if (
      request.method === 'POST' &&
      pathname.endsWith('/send-code') &&
      body.scenario === 'signup'
    ) {
      await enforceSignupSendCodePolicy(body, deps);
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
  };
}

/**
 * Backward-compatible default hook (without send-code DI dependencies).
 */
export const authBodyPolicyHook = createAuthBodyPolicyHook();
