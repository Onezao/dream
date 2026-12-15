/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

export type E2ERole = 'admin' | 'monitor' | 'teacher' | 'parent';

export interface RoleCredentials {
  email: string;
  password: string;
}

export interface LiveE2EConfig {
  baseUrl: string;
  roles: Record<E2ERole, RoleCredentials>;
}

const DEFAULT_CREDENTIAL_FILE = path.resolve(process.cwd(), 'tmp/e2e_live.txt');
const DEFAULT_ENV_FILE = path.resolve(process.cwd(), '.env.e2e');

function loadDotEnvIfPresent(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  const result: Record<string, string> = {};
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key) {
      result[key] = value;
    }
  }
  return result;
}

function parseCredentialFile(filePath: string): Partial<{
  baseUrl: string;
  roles: Partial<Record<E2ERole, RoleCredentials>>;
}> {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  const lines = fs
    .readFileSync(filePath, 'utf-8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let baseUrl: string | undefined;
  const roles: Partial<Record<E2ERole, RoleCredentials>> = {};
  let activeRole: E2ERole | null = null;
  let pendingEmail: string | null = null;

  for (const line of lines) {
    if (/^https?:\/\//i.test(line)) {
      baseUrl = line.replace(/\/+$/, '');
      continue;
    }
    if (/管理员/.test(line)) {
      activeRole = 'admin';
      pendingEmail = null;
      continue;
    }
    if (/班长/.test(line)) {
      activeRole = 'monitor';
      pendingEmail = null;
      continue;
    }
    if (/老师/.test(line)) {
      activeRole = 'teacher';
      pendingEmail = null;
      continue;
    }
    if (/家长/.test(line)) {
      activeRole = 'parent';
      pendingEmail = null;
      continue;
    }
    if (!activeRole) {
      continue;
    }
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(line)) {
      pendingEmail = line;
      continue;
    }
    if (pendingEmail && !line.startsWith('密码')) {
      roles[activeRole] = {
        email: pendingEmail,
        password: line,
      };
      pendingEmail = null;
    }
  }

  return { baseUrl, roles };
}

let cachedConfig: LiveE2EConfig | null = null;

/**
 * Load remote test environment URL and role credentials from process.env / .env.e2e / tmp/e2e_live.txt.
 * Never logs or exposes credential values in error messages.
 */
export function getLiveE2EConfig(): LiveE2EConfig {
  if (cachedConfig) {
    return cachedConfig;
  }

  const dotEnv = loadDotEnvIfPresent(DEFAULT_ENV_FILE);
  const readEnv = (key: string): string | undefined => process.env[key] || dotEnv[key];

  const txtFile = readEnv('E2E_CREDENTIAL_FILE') || DEFAULT_CREDENTIAL_FILE;
  const parsedTxt = parseCredentialFile(txtFile);

  const baseUrl = (readEnv('E2E_BASE_URL') || parsedTxt.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('Missing E2E_BASE_URL (set in .env.e2e, process.env, or tmp/e2e_live.txt)');
  }

  const roleList: E2ERole[] = ['admin', 'monitor', 'teacher', 'parent'];
  const roles = {} as Record<E2ERole, RoleCredentials>;

  for (const role of roleList) {
    const prefix = `E2E_${role.toUpperCase()}`;
    const email = readEnv(`${prefix}_EMAIL`) || parsedTxt.roles?.[role]?.email;
    const password = readEnv(`${prefix}_PASSWORD`) || parsedTxt.roles?.[role]?.password;
    if (!email || !password) {
      throw new Error(
        `Missing credentials for role "${role}" (expected ${prefix}_EMAIL/${prefix}_PASSWORD or tmp/e2e_live.txt)`
      );
    }
    roles[role] = { email, password };
  }

  cachedConfig = { baseUrl, roles };
  return cachedConfig;
}

export function getAuthStatePath(role: E2ERole): string {
  return path.resolve(process.cwd(), `e2e-live/.auth/${role}.json`);
}
