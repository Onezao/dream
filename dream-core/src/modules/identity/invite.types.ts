/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';
import type {
  InviteLinkStatus,
  InviteTargetRoleHint,
} from '../../db/RegistrationInviteLinkMapper.js';

export const InviteTargetRoleHintSchema = z.enum(['parent', 'teacher']);

export const InviteLinkStatusSchema = z.enum(['UNUSED', 'USED', 'REVOKED']);

export const CreateInviteLinkSchema = z.object({
  targetRoleHint: InviteTargetRoleHintSchema,
  internalNote: z
    .string()
    .trim()
    .min(1, 'Internal note is required')
    .max(50, 'Internal note must be at most 50 characters'),
});
export type CreateInviteLinkInput = z.infer<typeof CreateInviteLinkSchema>;

export const UpdateInviteNoteSchema = z.object({
  internalNote: z
    .string()
    .trim()
    .min(1, 'Internal note is required')
    .max(50, 'Internal note must be at most 50 characters'),
});
export type UpdateInviteNoteInput = z.infer<typeof UpdateInviteNoteSchema>;

export const ListInviteLinksQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(['ALL', 'UNUSED', 'USED', 'REVOKED']).optional().default('ALL'),
  targetRoleHint: InviteTargetRoleHintSchema.optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListInviteLinksQueryInput = z.infer<typeof ListInviteLinksQuerySchema>;

export const InviteAgreementItemSchema = z.object({
  key: z.enum(['user_agreement', 'privacy_policy']),
  version: z.number().int().positive(),
});

export const RegisterWithInviteSchema = z.object({
  nickname: z
    .string()
    .trim()
    .min(1, 'Nickname is required')
    .max(30, 'Nickname must be at most 30 characters'),
  email: z
    .string()
    .trim()
    .email('Invalid email format')
    .transform((value) => value.toLowerCase()),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
  verificationCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Verification code must be 6 digits'),
  gender: z.enum(['male', 'female', 'unknown']).optional(),
  agreements: z
    .array(InviteAgreementItemSchema)
    .min(2, 'User agreement and privacy policy must be accepted'),
});
export type RegisterWithInviteInput = z.infer<typeof RegisterWithInviteSchema>;

export interface AuthSignupAgreementInput {
  key: 'user_agreement' | 'privacy_policy';
  version: number;
}

export interface AuthSignupInput {
  nickname: string;
  email: string;
  password: string;
  verificationCode: string;
  gender?: 'male' | 'female' | 'unknown';
  agreements: AuthSignupAgreementInput[];
}

export interface AuthSignupResult {
  accountId: string;
  email: string;
  nickname: string;
}

/**
 * Port implemented in dream-backend wrapping the dedicated inviteAuthService instance
 * so dream-core remains decoupled from @topeetop/auth-core internals.
 */
export interface AuthSignupPort {
  signup(input: AuthSignupInput): Promise<AuthSignupResult>;
}

export interface InviteActor {
  accountId: string;
  role: 'admin' | 'monitor';
  monitorProfileId?: string | null;
}

export interface PublicInviteCheckDto {
  valid: boolean;
  status: InviteLinkStatus;
  targetRoleHint: InviteTargetRoleHint;
  defaultLocale: 'zh-CN' | 'en-US';
}

export interface CreateInviteLinkResultDto {
  id: string;
  inviteToken: string;
  inviteUrl: string;
  targetRoleHint: InviteTargetRoleHint;
  internalNote: string;
  status: 'UNUSED';
  createdAt: Date;
}

export interface InviteLinkListItemDto {
  id: string;
  inviteToken: string;
  inviteUrl: string;
  targetRoleHint: InviteTargetRoleHint;
  internalNote: string;
  status: InviteLinkStatus;
  createdByAccountId: string;
  createdByMonitorId: string | null;
  createdByName: string | null;
  registeredAccountId: string | null;
  registeredEmail: string | null;
  registeredNickname: string | null;
  teacherProfileId: string | null;
  usedAt: Date | null;
  revokedByAccountId: string | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InviteLinkListResultDto {
  items: InviteLinkListItemDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface InviteRegistrationResultDto {
  accountId: string;
  email: string;
  nickname: string;
  targetRoleHint: InviteTargetRoleHint;
  defaultLocale: 'zh-CN' | 'en-US';
  teacherProfileId: string | null;
}
