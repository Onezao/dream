/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface JobExecutionContext {
  scheduledAt: Date;
  taskId: string | null;
  cronName: string | null;
  traceId: string | null;
  idempotencyKey: string | null;
  body?: unknown;
}

export type JobHandler = (ctx?: JobExecutionContext) => Promise<unknown> | unknown;
