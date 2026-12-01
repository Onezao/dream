/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';

export const MAX_TASK_RELAY_PAYLOAD_BYTES = 200 * 1024;

export const TASK_RELAY_HEADER_KEYS = {
  TOKEN: 'x-task-relay-token',
  TASK_ID: 'x-relay-task-id',
  CRON_NAME: 'x-relay-cron-name',
  SCHEDULED_TIME: 'x-relay-scheduled-time',
  TRACE_ID: 'x-trace-id',
  IDEMPOTENCY_KEY: 'x-idempotency-key',
} as const;

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface BuildTaskRelayRequestInput {
  url: string;
  httpMethod?: 'POST' | 'PUT';
  payload: unknown;
  idempotencyKey: string;
  traceId: string;
  headers?: Record<string, string>;
  authToken?: string;
}

export interface TaskRelayHttpRequest {
  httpMethod: 'POST' | 'PUT';
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface InboundCronMetadata {
  scheduledAt: Date;
  hasScheduledTimeHeader: boolean;
  taskId: string | null;
  cronName: string | null;
  traceId: string | null;
  idempotencyKey: string | null;
}

export interface BuildCronScheduleEnvelopeInput {
  name: string;
  cronExpression: string;
  queue: string;
  url: string;
  httpMethod?: 'POST' | 'PUT';
  timezone?: string;
  enabled?: boolean;
  misfirePolicy?: 'SKIP' | 'RUN_ONCE';
  payload?: unknown;
  headers?: Record<string, string>;
  authToken?: string;
}

export interface CronScheduleEnvelope {
  name: string;
  cronExpression: string;
  timezone: string;
  queue: string;
  enabled: boolean;
  misfirePolicy: 'SKIP' | 'RUN_ONCE';
  httpRequest: {
    url: string;
    httpMethod: 'POST' | 'PUT';
    headers: Record<string, string>;
    body: string;
  };
}

/**
 * Formats a `Date` as `YYYY-MM-DD` in `Asia/Shanghai` (UTC+8), independent of host OS timezone.
 */
export function formatUtc8Date(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new ApiError('Invalid date for UTC+8 formatting', 400, 'INVALID_DATE');
  }
  return new Date(date.getTime() + UTC8_OFFSET_MS).toISOString().slice(0, 10);
}

function encodeTaskPayloadBase64(payload: unknown): string {
  const serialized = JSON.stringify(payload ?? {}) ?? '{}';
  const bodyBase64 = Buffer.from(serialized, 'utf8').toString('base64');
  const encodedBytes = Buffer.byteLength(bodyBase64, 'utf8');

  if (encodedBytes > MAX_TASK_RELAY_PAYLOAD_BYTES) {
    throw new ApiError(
      `Task relay Base64 payload (${encodedBytes} bytes) exceeds 200KB limit`,
      400,
      'TASK_PAYLOAD_TOO_LARGE'
    );
  }

  return bodyBase64;
}

function readHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  targetKey: string
): string | null {
  let raw = headers[targetKey];
  if (raw === undefined) {
    const normalizedTarget = targetKey.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === normalizedTarget) {
        raw = value;
        break;
      }
    }
  }

  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate !== 'string') {
    return null;
  }

  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Builds Cloud Tasks / TaskRelay HTTP request envelopes with Base64-encoded JSON bodies,
 * 200KB payload enforcement, mandatory trace/idempotency headers, and timing-safe signature verification.
 */
export class TaskRelayDispatcher {
  /**
   * Encodes `payload` as Base64 UTF-8 JSON, enforces `<= 200 * 1024` bytes,
   * and attaches `x-trace-id` and `x-idempotency-key` headers.
   */
  static buildHttpRequest(input: BuildTaskRelayRequestInput): TaskRelayHttpRequest {
    const url = input.url.trim();
    const idempotencyKey = input.idempotencyKey.trim();
    const traceId = input.traceId.trim();

    if (!url) {
      throw new ApiError('Task relay target URL is required', 400, 'INVALID_TASK_URL');
    }
    if (!idempotencyKey || !traceId) {
      throw new ApiError(
        'Both idempotencyKey and traceId are required for task relay dispatch',
        400,
        'MISSING_TASK_METADATA'
      );
    }

    const bodyBase64 = encodeTaskPayloadBase64(input.payload);

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      [TASK_RELAY_HEADER_KEYS.TRACE_ID]: traceId,
      [TASK_RELAY_HEADER_KEYS.IDEMPOTENCY_KEY]: idempotencyKey,
      ...(input.headers ?? {}),
    };

    if (input.authToken) {
      headers[TASK_RELAY_HEADER_KEYS.TOKEN] = input.authToken;
    }

    return {
      httpMethod: input.httpMethod ?? 'POST',
      url,
      headers,
      body: bodyBase64,
    };
  }

  /**
   * Builds a recurring Cron schedule envelope compatible with `@topeetop/task-relay-client`'s `CronScheduleData`.
   */
  static buildCronScheduleEnvelope(input: BuildCronScheduleEnvelopeInput): CronScheduleEnvelope {
    const name = input.name.trim();
    const cronExpression = input.cronExpression.trim();
    const queue = input.queue.trim();
    const url = input.url.trim();

    if (!name) {
      throw new ApiError('Cron schedule name is required', 400, 'INVALID_CRON_NAME');
    }
    if (!cronExpression || cronExpression.split(/\s+/).length !== 5) {
      throw new ApiError(
        'Cron expression must be a standard 5-field minute expression',
        400,
        'INVALID_CRON_EXPRESSION'
      );
    }
    if (!queue) {
      throw new ApiError('Cron schedule queue is required', 400, 'INVALID_CRON_QUEUE');
    }
    if (!url) {
      throw new ApiError('Task relay target URL is required', 400, 'INVALID_TASK_URL');
    }

    const bodyBase64 = encodeTaskPayloadBase64(input.payload ?? { source: 'cron' });
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(input.headers ?? {}),
    };

    if (input.authToken) {
      headers[TASK_RELAY_HEADER_KEYS.TOKEN] = input.authToken;
    }

    return {
      name,
      cronExpression,
      timezone: input.timezone?.trim() || 'Asia/Shanghai',
      queue,
      enabled: input.enabled ?? true,
      misfirePolicy: input.misfirePolicy ?? 'RUN_ONCE',
      httpRequest: {
        url,
        httpMethod: input.httpMethod ?? 'POST',
        headers,
        body: bodyBase64,
      },
    };
  }

  /**
   * Parses inbound TaskRelay Cron HTTP callback headers into typed metadata with deterministic timestamp fallback.
   */
  static parseInboundCronHeaders(
    headers: Record<string, string | string[] | undefined>,
    fallbackNow?: Date
  ): InboundCronMetadata {
    const scheduledTimeRaw = readHeaderValue(headers, TASK_RELAY_HEADER_KEYS.SCHEDULED_TIME);
    let scheduledAt: Date;
    let hasScheduledTimeHeader = false;

    if (scheduledTimeRaw !== null) {
      const parsed = new Date(scheduledTimeRaw);
      if (Number.isNaN(parsed.getTime())) {
        throw new ApiError(
          'Invalid x-relay-scheduled-time header',
          400,
          'INVALID_SCHEDULED_TIME'
        );
      }
      scheduledAt = parsed;
      hasScheduledTimeHeader = true;
    } else {
      scheduledAt = fallbackNow ?? new Date();
    }

    return {
      scheduledAt,
      hasScheduledTimeHeader,
      taskId: readHeaderValue(headers, TASK_RELAY_HEADER_KEYS.TASK_ID),
      cronName: readHeaderValue(headers, TASK_RELAY_HEADER_KEYS.CRON_NAME),
      traceId: readHeaderValue(headers, TASK_RELAY_HEADER_KEYS.TRACE_ID),
      idempotencyKey: readHeaderValue(headers, TASK_RELAY_HEADER_KEYS.IDEMPOTENCY_KEY),
    };
  }

  /**
   * Verifies an inbound TaskRelay token against the expected shared secret using `crypto.timingSafeEqual`.
   */
  static verifyTaskRelaySignature(
    headerToken: string | undefined | null,
    expectedToken: string | undefined | null
  ): boolean {
    if (!headerToken || !expectedToken) {
      return false;
    }

    const actualBuf = Buffer.from(headerToken, 'utf8');
    const expectedBuf = Buffer.from(expectedToken, 'utf8');
    if (actualBuf.length !== expectedBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  }
}
