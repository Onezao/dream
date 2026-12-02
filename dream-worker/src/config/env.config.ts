/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';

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
    TASK_RELAY_QUEUE_NAME: z.string().default('dream-cron-jobs'),
    TASK_RELAY_INBOUND_SECRET: z.string().optional(),
    WORKER_PUBLIC_BASE_URL: z.string().optional(),
    EMAIL_API_KEY: z.string().optional(),
    EMAIL_SENDER_EMAIL: z
      .preprocess(
        (val) => (typeof val === 'string' ? val.replace(/['"]/g, '').trim() : val),
        z.string().email()
      )
      .default('hai@topee.top'),
    EMAIL_SENDER_NAME: z.string().default('Topee'),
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

export function getWorkerConfig(): WorkerConfig {
  if (cachedConfig) {
    return cachedConfig;
  }

  const result = workerEnvSchema.safeParse(process.env);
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
