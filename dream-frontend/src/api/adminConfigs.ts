/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { request } from './auth';

interface ApiEnvelope<T> {
  data: T;
}

export interface SystemConfigItemDto {
  id: string;
  configKey: string;
  valueJson: unknown;
  description: string;
  isEditable: boolean;
  isLockedImmutable: boolean;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TempBookingWindowValue {
  minDays: number;
  maxDays: number;
}

export interface TeacherAnomalyThresholdValue {
  rollingDays: number;
  ratioLimit: number;
  countLimit: number;
}

/**
 * List all system operational configurations for the admin settings view.
 */
export async function fetchAdminConfigs(): Promise<SystemConfigItemDto[]> {
  const response = await request<ApiEnvelope<SystemConfigItemDto[]>>('/api/dream/v1/admin/configs', {
    method: 'GET',
  });
  return Array.isArray(response?.data) ? response.data : [];
}
