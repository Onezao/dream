/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';

export type FileVisibility = 'public' | 'private';

export const PRIVATE_RESOURCE_TYPES = [
  'student_classin_qr',
  'teacher_classin_qr',
  'monitor_wechat_qr',
  'course_order',
  'credit_deduction',
  'transfer_order',
  'salary_report',
] as const;

export type PrivateResourceType = (typeof PRIVATE_RESOURCE_TYPES)[number];

export const FILE_BIZ_TYPES = [
  'account_avatar',
  'student_avatar',
  'student_classin_qr',
  'teacher_photo',
  'teacher_video',
  'courseware_cover',
  'courseware_sample',
  'teacher_classin_qr',
  'monitor_wechat_qr',
  'order_payment_proof',
  'refund_proof',
  'transfer_proof',
  'salary_payout_proof',
] as const;

export type FileBizType = (typeof FILE_BIZ_TYPES)[number];

export interface FileBizPolicy {
  visibility: FileVisibility;
  keyPrefix: string;
  resourceType: PrivateResourceType | null;
  allowedMimeTypes: readonly string[];
  maxSizeBytes: number;
}

export const FILE_BIZ_POLICY_MAP: Record<FileBizType, FileBizPolicy> = {
  account_avatar: {
    visibility: 'public',
    keyPrefix: 'dream/accounts/avatars',
    resourceType: null,
    allowedMimeTypes: ['image/webp'],
    maxSizeBytes: 2 * 1024 * 1024,
  },
  student_avatar: {
    visibility: 'public',
    keyPrefix: 'dream/students/avatars',
    resourceType: null,
    allowedMimeTypes: ['image/webp'],
    maxSizeBytes: 2 * 1024 * 1024,
  },
  student_classin_qr: {
    visibility: 'private',
    keyPrefix: 'private/dream/students/qr',
    resourceType: 'student_classin_qr',
    allowedMimeTypes: ['image/webp'],
    maxSizeBytes: 1 * 1024 * 1024,
  },
  teacher_photo: {
    visibility: 'public',
    keyPrefix: 'dream/teachers/photos',
    resourceType: null,
    allowedMimeTypes: ['image/webp'],
    maxSizeBytes: 1 * 1024 * 1024,
  },
  teacher_video: {
    visibility: 'public',
    keyPrefix: 'dream/teachers/videos',
    resourceType: null,
    allowedMimeTypes: ['video/mp4'],
    maxSizeBytes: 50 * 1024 * 1024,
  },
  courseware_cover: {
    visibility: 'public',
    keyPrefix: 'dream/courseware/covers',
    resourceType: null,
    allowedMimeTypes: ['image/webp'],
    maxSizeBytes: 1 * 1024 * 1024,
  },
  courseware_sample: {
    visibility: 'public',
    keyPrefix: 'dream/courseware/samples',
    resourceType: null,
    allowedMimeTypes: ['image/webp'],
    maxSizeBytes: 1 * 1024 * 1024,
  },
  teacher_classin_qr: {
    visibility: 'private',
    keyPrefix: 'private/dream/teachers/qr',
    resourceType: 'teacher_classin_qr',
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    maxSizeBytes: 1 * 1024 * 1024,
  },
  monitor_wechat_qr: {
    visibility: 'private',
    keyPrefix: 'private/dream/monitors/qr',
    resourceType: 'monitor_wechat_qr',
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    maxSizeBytes: 1 * 1024 * 1024,
  },
  order_payment_proof: {
    visibility: 'private',
    keyPrefix: 'private/dream/orders/proofs',
    resourceType: 'course_order',
    allowedMimeTypes: ['image/webp', 'image/jpeg', 'image/png', 'application/pdf'],
    maxSizeBytes: 10 * 1024 * 1024,
  },
  refund_proof: {
    visibility: 'private',
    keyPrefix: 'private/dream/refunds/proofs',
    resourceType: 'credit_deduction',
    allowedMimeTypes: ['image/webp', 'image/jpeg', 'image/png', 'application/pdf'],
    maxSizeBytes: 10 * 1024 * 1024,
  },
  transfer_proof: {
    visibility: 'private',
    keyPrefix: 'private/dream/transfers/proofs',
    resourceType: 'transfer_order',
    allowedMimeTypes: ['image/webp', 'image/jpeg', 'image/png', 'application/pdf'],
    maxSizeBytes: 10 * 1024 * 1024,
  },
  salary_payout_proof: {
    visibility: 'private',
    keyPrefix: 'private/dream/salaries/proofs',
    resourceType: 'salary_report',
    allowedMimeTypes: ['image/webp', 'image/jpeg', 'image/png', 'application/pdf'],
    maxSizeBytes: 10 * 1024 * 1024,
  },
};

export const CreateFileUploadUrlSchema = z.object({
  bizType: z.enum(FILE_BIZ_TYPES),
  contentType: z.string().trim().min(1).max(120),
  fileSizeBytes: z.number().int().positive(),
  fileName: z.string().trim().min(1).max(255).optional(),
});

export type CreateFileUploadUrlInput = z.infer<typeof CreateFileUploadUrlSchema>;

export const CreatePrivateReadUrlSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .refine((val) => val.startsWith('private/dream/'), {
      message: 'Private object key must start with private/dream/',
    }),
  resourceType: z.enum(PRIVATE_RESOURCE_TYPES).optional(),
  resourceId: z.string().trim().min(1).max(64).optional(),
});

export type CreatePrivateReadUrlInput = z.infer<typeof CreatePrivateReadUrlSchema>;

export interface FileAccessGuardInput {
  actorAccountId: string;
  resourceType: PrivateResourceType;
  resourceId: string;
  key: string;
}

export interface FileAccessGuardPort {
  assertCanRead(input: FileAccessGuardInput): Promise<void>;
}

export interface FileUploadUrlDto {
  uploadUrl: string;
  key: string;
  isPrivate: boolean;
  publicUrl: string | null;
  expiresInSeconds: number;
}

export interface PrivateReadUrlDto {
  readUrl: string;
  key: string;
  expiresInSeconds: number;
}
