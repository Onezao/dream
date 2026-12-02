/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { SystemConfigService, ValidationService } from '@topeetop/auth-core';
import { ApiError } from '@topeetop/shared-core';

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001F\u007F​-‍﻿]/;
const NICKNAME_MAX_CODE_POINTS = 30;

/**
 * Counts how many of the three password categories are present:
 * English letters, digits, and special characters.
 */
export function countPasswordCategories(password: string): number {
  let categories = 0;
  if (/[A-Za-z]/.test(password)) {
    categories += 1;
  }
  if (/[0-9]/.test(password)) {
    categories += 1;
  }
  if (/[^A-Za-z0-9]/.test(password)) {
    categories += 1;
  }
  return categories;
}

/**
 * Enforces the "at least 2 of 3 password categories" rule for password-writing
 * routes (signup / change password / reset password).
 */
export function assertPasswordComplexity(password: string): void {
  if (countPasswordCategories(password) < 2) {
    throw new ApiError(
      'Password must include at least two of: letters, numbers, special characters',
      400,
      'PASSWORD_TOO_WEAK'
    );
  }
}

/**
 * Normalizes and validates a nickname submitted through auth-core `data.nickname`.
 * Required, trimmed, 1-30 Unicode code points, without control/zero-width characters.
 */
export function assertValidNickname(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiError('Nickname is required', 400, 'INVALID_NICKNAME');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new ApiError('Nickname is required', 400, 'INVALID_NICKNAME');
  }
  if (CONTROL_CHARACTER_PATTERN.test(trimmed)) {
    throw new ApiError('Nickname contains invalid characters', 400, 'INVALID_NICKNAME');
  }
  if (Array.from(trimmed).length > NICKNAME_MAX_CODE_POINTS) {
    throw new ApiError(
      `Nickname must be at most ${NICKNAME_MAX_CODE_POINTS} characters`,
      400,
      'INVALID_NICKNAME'
    );
  }
  return trimmed;
}

/**
 * Auth-core calls `validatePasswordPolicy` on login as well as on password writes.
 * This override intentionally enforces only the minimum length globally so that
 * login stays backward compatible; the 2-of-3 complexity rule is enforced at the
 * password-writing route boundary by `authBodyPolicyHook`.
 */
export class DreamValidationService extends ValidationService {
  private readonly systemConfig: SystemConfigService;

  constructor(deps: { systemConfig: SystemConfigService }) {
    super(deps);
    this.systemConfig = deps.systemConfig;
  }

  async validatePasswordPolicy(password: string): Promise<void> {
    if (!password) {
      return;
    }

    const minLen = (await this.systemConfig.getInt('security.password_min_len', 8)) || 8;
    if (password.length < minLen) {
      throw new ApiError(
        `Password must be at least ${minLen} characters long`,
        400,
        'PASSWORD_TOO_SHORT'
      );
    }
  }
}
