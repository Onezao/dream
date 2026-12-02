/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request } from './auth';

export interface CandidateTeacherRankedItem {
  teacherId: string;
  displayName: string;
  priceTierPoints: number | null;
  tierDelta: number | null;
  hasTaughtBefore: boolean;
  weeklyBookedCount: number;
  isCrossHighTier: boolean;
}

export interface FindCandidatesResponse {
  candidates: CandidateTeacherRankedItem[];
  requiresHighTierWarning: boolean;
}

export interface OneStepSubstitutionPayload {
  timeslotIds: string[];
  mode: 'ASSIGN' | 'LEAVE_ONLY';
  subTeacherId?: string;
  attribution?: 'TEACHER_REASON' | 'ADMIN_ADJUST';
  reason: string;
}

export interface OneStepSubstitutionResponse {
  ticketIds: string[];
  operationRecordId: string;
  crossTierMarked: boolean;
  isCrossGroupRescue: boolean;
}

export interface AssignTicketPayload {
  subTeacherId: string;
  attribution?: 'TEACHER_REASON' | 'ADMIN_ADJUST';
  reason?: string;
}

export interface AssignTicketResponse {
  ticketId: string;
  timeslotId: string;
  substituteTeacherId: string;
  isCrossGroupRescue: boolean;
}

export interface RevokeTicketResponse {
  ticketId: string;
  timeslotId: string;
  resultingTicketStatus: 'PENDING_ASSIGN' | 'CANCELLED';
  resultingLeaveState: 'NONE' | 'PENDING_REASSIGN';
}

export async function getSubstitutionCandidates(params: {
  timeslotIds: string[];
  keyword?: string;
}): Promise<FindCandidatesResponse> {
  const sp = new URLSearchParams();
  sp.set('timeslotIds', params.timeslotIds.join(','));
  if (params.keyword?.trim()) sp.set('keyword', params.keyword.trim());
  return request<FindCandidatesResponse>(
    `/api/dream/v1/substitution/candidates?${sp.toString()}`
  );
}

export async function executeOneStepSubstitution(
  payload: OneStepSubstitutionPayload
): Promise<OneStepSubstitutionResponse> {
  return request<OneStepSubstitutionResponse>('/api/dream/v1/substitution/one-step', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function assignSubstitutionTicket(
  ticketId: string,
  payload: AssignTicketPayload
): Promise<AssignTicketResponse> {
  return request<AssignTicketResponse>(
    `/api/dream/v1/substitution/tickets/${encodeURIComponent(ticketId)}/assign`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function revokeSubstitutionTicket(
  ticketId: string,
  reason: string
): Promise<RevokeTicketResponse> {
  return request<RevokeTicketResponse>(
    `/api/dream/v1/substitution/tickets/${encodeURIComponent(ticketId)}/revoke`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }
  );
}
