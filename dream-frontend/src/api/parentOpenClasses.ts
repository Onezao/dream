/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request, type ApiResponse } from './auth';

const API_PREFIX = '/api/dream/v1';

export interface ParentOpenClassScheduleSummary {
  weekday: number;
  startTime: string;
  endTime: string;
}

export interface ParentOpenClassCoursewareSummary {
  coursewareName: string;
  levelName: string | null;
}

export interface ParentOpenClassChildDto {
  id: string;
  nickname: string;
}

export interface ParentOpenClassItemDto {
  id: string;
  name: string;
  shortName: string;
  maxStudents: number;
  remainingSeats: number;
  teacherDisplayName: string | null;
  scheduleSummaries: ParentOpenClassScheduleSummary[];
  coursewares: ParentOpenClassCoursewareSummary[];
  monitorDisplayName: string;
  hasMonitorWechatQr: boolean;
  enrolledChildIds: string[];
}

export interface ParentOpenClassesResponseDto {
  children: ParentOpenClassChildDto[];
  items: ParentOpenClassItemDto[];
}

export interface ParentOpenClassContactDto {
  classId: string;
  className: string;
  shortName: string;
  monitorProfileId: string;
  monitorDisplayName: string;
  hasMonitorWechatQr: boolean;
  monitorWechatQrKey: string | null;
}

export async function listParentOpenClasses(): Promise<ParentOpenClassesResponseDto> {
  const res = await request<ApiResponse<ParentOpenClassesResponseDto>>(
    `${API_PREFIX}/parent/open-classes`
  );
  return (
    res.data ?? {
      children: [],
      items: [],
    }
  );
}

export async function getParentOpenClassContact(
  classId: string
): Promise<ParentOpenClassContactDto> {
  const res = await request<ApiResponse<ParentOpenClassContactDto>>(
    `${API_PREFIX}/parent/open-classes/${encodeURIComponent(classId)}/contact`
  );
  if (!res.data) {
    throw new Error('Missing class owner contact data');
  }
  return res.data;
}
