/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';
import { EnvSecureConf } from '@topeetop/env-secure-conf';

const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z
      .string()
      .transform((val) => parseInt(val, 10))
      .pipe(z.number().positive())
      .default('8072'),
    HOST: z.string().default('0.0.0.0'),
    DB_URL: z.string().min(1, 'DB_URL is required'),
    DB_POOL_MAX: z
      .string()
      .transform((val) => parseInt(val, 10))
      .pipe(z.number().positive())
      .default('10'),
    DB_SSL: z
      .string()
      .transform((val) => val === 'true')
      .default('false'),
    TASK_RELAY_ENDPOINT: z.string().optional(),
    TASK_RELAY_TOKEN: z.string().optional(),
    TASK_RELAY_INBOUND_SECRET: z.string().optional(),
    WORKER_PUBLIC_BASE_URL: z.string().optional(),
    DELIVERY_ENDPOINT: z.string().optional(),
    DELIVERY_PSK: z.string().optional(),
    REPORT_RECOMPUTE_WINDOW_DAYS: z
      .string()
      .optional()
      .transform((val) => (val?.trim() ? parseInt(val.trim(), 10) : 7))
      .pipe(z.number().int().positive()),
    REPORT_SETTLEMENT_WINDOW_DAYS: z
      .string()
      .optional()
      .transform((val) => (val?.trim() ? parseInt(val.trim(), 10) : 84))
      .pipe(z.number().int().positive()),
    REPORT_SOFT_BUDGET_MS: z
      .string()
      .optional()
      .transform((val) => (val?.trim() ? parseInt(val.trim(), 10) : 1_200_000))
      .pipe(z.number().int().positive()),
    REPORT_MAX_CONTINUATIONS: z
      .string()
      .optional()
      .transform((val) => (val?.trim() ? parseInt(val.trim(), 10) : 6))
      .pipe(z.number().int().nonnegative()),
  })
  .superRefine((val, ctx) => {
    if (val.NODE_ENV !== 'production') {
      return;
    }

    if (!val.TASK_RELAY_ENDPOINT?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TASK_RELAY_ENDPOINT'],
        message: 'TASK_RELAY_ENDPOINT is required in production',
      });
    }

    if (!val.TASK_RELAY_TOKEN?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TASK_RELAY_TOKEN'],
        message: 'TASK_RELAY_TOKEN is required in production',
      });
    }

    const publicBaseUrl = val.WORKER_PUBLIC_BASE_URL?.trim();
    if (!publicBaseUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['WORKER_PUBLIC_BASE_URL'],
        message: 'WORKER_PUBLIC_BASE_URL is required in production',
      });
    } else {
      try {
        new URL(publicBaseUrl);
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['WORKER_PUBLIC_BASE_URL'],
          message: 'WORKER_PUBLIC_BASE_URL must be a valid URL',
        });
      }
    }

    if (!val.TASK_RELAY_INBOUND_SECRET?.trim() && !val.TASK_RELAY_TOKEN?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TASK_RELAY_INBOUND_SECRET'],
        message: 'TASK_RELAY_INBOUND_SECRET or TASK_RELAY_TOKEN is required in production',
      });
    }
  });

export type WorkerConfig = z.infer<typeof workerEnvSchema>;

let cachedConfig: WorkerConfig | null = null;

/**
 * Resolves the shared inbound verification secret for TaskRelay HTTP callbacks.
 */
export function resolveInboundSecret(config: WorkerConfig): string {
  return config.TASK_RELAY_INBOUND_SECRET?.trim() || config.TASK_RELAY_TOKEN?.trim() || '';
}

/**
 * Clears the cached worker configuration (intended for unit tests).
 */
export function resetWorkerConfigCache(): void {
  cachedConfig = null;
}

/**
 * Resolves a worker secret from its encrypted `*_CIPHER` env var using `SECRET_MASTER_KEY`,
 * falling back to the plaintext env var in non-production environments if decryption is unavailable.
 */
function resolveWorkerSecret(cipherKey: string, plainKey: string): string | undefined {
  const cipherVal = process.env[cipherKey]?.trim();
  const plainVal = process.env[plainKey]?.trim();
  const masterKey = process.env.SECRET_MASTER_KEY?.trim();
  const isProduction = process.env.NODE_ENV === 'production';

  if (cipherVal) {
    if (masterKey) {
      try {
        return EnvSecureConf.decrypt(cipherVal, masterKey);
      } catch (err: unknown) {
        console.error(`[WorkerConfig] Failed to decrypt ${cipherKey}: ${(err as Error).message}`);
        if (isProduction) {
          process.exit(1);
        }
      }
    } else {
      console.error(`[WorkerConfig] Detected ${cipherKey} without SECRET_MASTER_KEY.`);
      if (isProduction) {
        process.exit(1);
      }
    }
  }

  return plainVal || undefined;
}

/**
 * Resolves the worker DB SSL flag from `DB_SSL` or `DB_USE_SSL` as `'true'` or `'false'`.
 */
function resolveWorkerDbSsl(): 'true' | 'false' {
  const raw = (process.env.DB_SSL?.trim() ? process.env.DB_SSL : process.env.DB_USE_SSL)
    ?.trim()
    .toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes' ? 'true' : 'false';
}

/**
 * Reads a positive integer from `process.env[envName]`, falling back when missing or invalid.
 */
export function readPositiveIntEnv(envName: string, fallback: number): number {
  const raw = process.env[envName]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Reads a non-negative integer from `process.env[envName]`, falling back when missing or invalid.
 */
export function readNonNegativeIntEnv(envName: string, fallback: number): number {
  const raw = process.env[envName]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function getWorkerConfig(): WorkerConfig {
  if (cachedConfig) {
    return cachedConfig;
  }

  const resolvedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    DB_URL: resolveWorkerSecret('DB_URL_CIPHER', 'DB_URL'),
    TASK_RELAY_TOKEN: resolveWorkerSecret('TASK_RELAY_TOKEN_CIPHER', 'TASK_RELAY_TOKEN'),
    TASK_RELAY_INBOUND_SECRET: resolveWorkerSecret(
      'TASK_RELAY_INBOUND_SECRET_CIPHER',
      'TASK_RELAY_INBOUND_SECRET'
    ),
    DB_SSL: resolveWorkerDbSsl(),
  };

  const result = workerEnvSchema.safeParse(resolvedEnv);
  if (!result.success) {
    const errorDetails = result.error.errors
      .map((err) => `  - ${err.path.join('.')}: ${err.message}`)
      .join('\n');
    console.error(`[WorkerConfig] Environment variable validation failed:\n${errorDetails}`);
    process.exit(1);
  }

  cachedConfig = result.data;
  return cachedConfig;
}
