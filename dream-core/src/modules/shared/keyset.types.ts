/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';

export const KeysetCursorSchema = z.object({
  ts: z.string().datetime({ offset: true }),
  id: z.string().trim().min(1).max(64),
});

export type KeysetCursor = z.infer<typeof KeysetCursorSchema>;

export const KeysetSyncQuerySchema = z
  .object({
    cursorTs: z.string().datetime({ offset: true }).optional(),
    cursorId: z.string().trim().min(1).max(64).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((val) => (val.cursorTs === undefined) === (val.cursorId === undefined), {
    message: 'cursorTs and cursorId must be provided together',
  });

export type KeysetSyncQuery = z.infer<typeof KeysetSyncQuerySchema>;

export interface KeysetSyncPage<T> {
  items: T[];
  nextCursor: KeysetCursor | null;
  hasMore: boolean;
  serverTime: string;
}

export function buildKeysetSyncResponseSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: KeysetCursorSchema.nullable(),
    hasMore: z.boolean(),
    serverTime: z.string().datetime({ offset: true }),
  });
}
