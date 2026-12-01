/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import { ApiError } from '@topeetop/shared-core';

export const MAX_TASK_RELAY_PAYLOAD_BYTES = 200 * 1024;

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

    const serialized = JSON.stringify(input.payload ?? {});
    const bodyBase64 = Buffer.from(serialized, 'utf8').toString('base64');
    const encodedBytes = Buffer.byteLength(bodyBase64, 'utf8');

    if (encodedBytes > MAX_TASK_RELAY_PAYLOAD_BYTES) {
      throw new ApiError(
        `Task relay Base64 payload (${encodedBytes} bytes) exceeds 200KB limit`,
        400,
        'TASK_PAYLOAD_TOO_LARGE'
      );
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-trace-id': traceId,
      'x-idempotency-key': idempotencyKey,
      ...(input.headers ?? {}),
    };

    if (input.authToken) {
      headers['x-task-relay-token'] = input.authToken;
    }

    return {
      httpMethod: input.httpMethod ?? 'POST',
      url,
      headers,
      body: bodyBase64,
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
