/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { normalizeEmail, request, type ApiResponse } from './auth';

export type InviteTargetRoleHint = 'parent' | 'teacher';
export type InviteLinkStatus = 'UNUSED' | 'USED' | 'REVOKED';
export type InviteListStatusFilter = 'ALL' | InviteLinkStatus;

export interface PublicInviteCheckDto {
  valid: boolean;
  status: InviteLinkStatus;
  targetRoleHint: InviteTargetRoleHint;
  defaultLocale: 'zh-CN' | 'en-US';
}

export interface InviteAgreementItem {
  key: 'user_agreement' | 'privacy_policy';
  version: number;
}

export interface RegisterWithInvitePayload {
  nickname: string;
  email: string;
  password: string;
  verificationCode: string;
  gender?: 'male' | 'female' | 'unknown';
  agreements: InviteAgreementItem[];
}

export interface InviteRegistrationResultDto {
  accountId: string;
  email: string;
  nickname: string;
  targetRoleHint: InviteTargetRoleHint;
  defaultLocale: 'zh-CN' | 'en-US';
  teacherProfileId: string | null;
}

export interface CreateInviteLinkPayload {
  targetRoleHint: InviteTargetRoleHint;
  internalNote: string;
}

export interface CreateInviteLinkResultDto {
  id: string;
  inviteToken: string;
  inviteUrl: string;
  targetRoleHint: InviteTargetRoleHint;
  internalNote: string;
  status: 'UNUSED';
  createdAt: string;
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
  usedAt: string | null;
  revokedByAccountId: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InviteLinkListResultDto {
  items: InviteLinkListItemDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ListInviteLinksQuery {
  page?: number;
  pageSize?: number;
  status?: InviteListStatusFilter;
  targetRoleHint?: InviteTargetRoleHint;
  q?: string;
}

const API_PREFIX = '/api/dream/v1';

function unwrapData<T>(res: ApiResponse<T>): T {
  if (res.data === undefined) {
    throw new Error('Unexpected empty API response');
  }
  return res.data;
}

export async function inspectInvitePublic(token: string): Promise<PublicInviteCheckDto> {
  return request<PublicInviteCheckDto>(
    `${API_PREFIX}/public/invites/${encodeURIComponent(token.trim())}`,
    {
      method: 'GET',
    }
  );
}

export async function registerWithInvite(
  token: string,
  payload: RegisterWithInvitePayload
): Promise<InviteRegistrationResultDto> {
  return request<InviteRegistrationResultDto>(
    `${API_PREFIX}/public/invites/${encodeURIComponent(token.trim())}/register`,
    {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        email: normalizeEmail(payload.email),
      }),
    }
  );
}

export async function listStaffInvites(
  query: ListInviteLinksQuery = {}
): Promise<InviteLinkListResultDto> {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  if (query.status) params.set('status', query.status);
  if (query.targetRoleHint) params.set('targetRoleHint', query.targetRoleHint);
  if (query.q && query.q.trim()) params.set('q', query.q.trim());
  const qs = params.toString();
  const res = await request<ApiResponse<InviteLinkListResultDto>>(
    `${API_PREFIX}/staff/invites${qs ? `?${qs}` : ''}`,
    {
      method: 'GET',
    }
  );
  return unwrapData(res);
}

export async function createStaffInvite(
  payload: CreateInviteLinkPayload
): Promise<CreateInviteLinkResultDto> {
  const res = await request<ApiResponse<CreateInviteLinkResultDto>>(
    `${API_PREFIX}/staff/invites`,
    {
      method: 'POST',
      body: JSON.stringify({
        targetRoleHint: payload.targetRoleHint,
        internalNote: payload.internalNote.trim(),
      }),
    }
  );
  return unwrapData(res);
}

export async function updateStaffInviteNote(
  id: string,
  internalNote: string
): Promise<InviteLinkListItemDto> {
  const res = await request<ApiResponse<InviteLinkListItemDto>>(
    `${API_PREFIX}/staff/invites/${encodeURIComponent(id)}/note`,
    {
      method: 'PATCH',
      body: JSON.stringify({ internalNote: internalNote.trim() }),
    }
  );
  return unwrapData(res);
}

export async function revokeStaffInvite(id: string): Promise<InviteLinkListItemDto> {
  const res = await request<ApiResponse<InviteLinkListItemDto>>(
    `${API_PREFIX}/staff/invites/${encodeURIComponent(id)}/revoke`,
    {
      method: 'POST',
    }
  );
  return unwrapData(res);
}
