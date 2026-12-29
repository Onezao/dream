/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';

export const P0_MUTABLE_CONFIG_SCHEMAS = {
  temp_booking_window_days: z
    .object({
      minDays: z.number().int().min(0).max(30),
      maxDays: z.number().int().min(1).max(60),
    })
    .refine((val) => val.minDays <= val.maxDays, {
      message: 'minDays must be less than or equal to maxDays',
    }),
  parent_leave_cutoff_hours: z.number().int().min(1).max(720),
  parent_reschedule_cutoff_hours: z.number().int().min(1).max(720),
  auto_renewal_overdue_cancel_hours: z.number().int().min(1).max(720),
  auto_renewal_urgent_remind_hours: z.number().int().min(24).max(72),
  trial_order_max_lessons: z.number().int().min(1).max(100),
  teacher_anomaly_alert_threshold: z.object({
    rollingDays: z.number().int().min(1).max(365),
    ratioLimit: z.number().gt(0).lte(1),
    countLimit: z.number().int().min(1).max(100),
  }),
} as const;

export type P0MutableConfigKey = keyof typeof P0_MUTABLE_CONFIG_SCHEMAS;

export const UpdateSystemConfigSchema = z.object({
  valueJson: z.unknown().refine((val) => val !== undefined, {
    message: 'valueJson is required',
  }),
  reason: z.string().trim().min(1).max(500).optional(),
});

export type UpdateSystemConfigInput = z.infer<typeof UpdateSystemConfigSchema>;
