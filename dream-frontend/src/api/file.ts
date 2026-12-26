/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { resolveApiErrorMessage } from '../utils/apiError';
import { beginWrite } from '../utils/pwaLifecycle';
import type { PresignedUploadResult, PrivateReadUrlResult } from '../types';

export type FileBizType =
  | 'account_avatar'
  | 'student_avatar'
  | 'student_classin_qr'
  | 'teacher_photo'
  | 'teacher_video'
  | 'courseware_cover'
  | 'courseware_sample'
  | 'teacher_classin_qr'
  | 'monitor_wechat_qr'
  | 'order_payment_proof'
  | 'refund_proof'
  | 'transfer_proof'
  | 'salary_payout_proof';

export type AllowedFileContentType =
  | 'image/webp'
  | 'image/jpeg'
  | 'image/png'
  | 'video/mp4'
  | 'application/pdf';

export interface GetUploadUrlInput {
  bizType: FileBizType;
  contentType: AllowedFileContentType;
  fileSizeBytes?: number;
  contentLength?: number;
  fileName?: string;
}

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

export interface GetPrivateReadUrlInput {
  key: string;
  resourceType: PrivateResourceType;
  resourceId: string;
}

const API_PREFIX = '/api/dream/v1';

function buildAuthHeaders(): Record<string, string> {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('access_token') : null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

/**
 * 1. 获取对象存储预签名上传凭证
 */
export async function getPresignedUploadUrl(
  input: GetUploadUrlInput
): Promise<PresignedUploadResult> {
  const payload = {
    bizType: input.bizType,
    contentType: input.contentType,
    fileSizeBytes: input.fileSizeBytes ?? input.contentLength ?? 0,
    ...(input.fileName ? { fileName: input.fileName } : {}),
  };

  const endWrite = beginWrite('api');
  try {
    const res = await fetch(`${API_PREFIX}/files/upload-url`, {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: JSON.stringify(payload),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      throw new Error(resolveApiErrorMessage(json, res.status));
    }

    return json.data as PresignedUploadResult;
  } finally {
    endWrite();
  }
}

/**
 * 2. 获取私有对象存储 180s 临时读取签名 URL
 */
export async function getPrivateReadUrl(
  input: GetPrivateReadUrlInput
): Promise<PrivateReadUrlResult> {
  const res = await fetch(`${API_PREFIX}/files/read-url`, {
    method: 'POST',
    headers: buildAuthHeaders(),
    body: JSON.stringify(input),
  });

  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new Error(resolveApiErrorMessage(json, res.status));
  }

  return json.data as PrivateReadUrlResult;
}

/**
 * 3. 客户端直接 PUT 上传文件至对象存储 (S3/R2)
 */
export async function uploadFileToPresignedUrl(
  uploadUrl: string,
  fileOrBlob: Blob | File,
  contentType: string,
  onProgress?: (progressPercent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const endWrite = beginWrite('upload');
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl, true);
      xhr.setRequestHeader('Content-Type', contentType);

      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            const percent = Math.round((e.loaded / e.total) * 100);
            onProgress(percent);
          }
        };
      }

      xhr.onload = () => {
        endWrite();
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          reject(new Error(`Storage PUT failed with status ${xhr.status}`));
        }
      };

      xhr.onerror = () => {
        endWrite();
        reject(new Error('Network error during storage upload'));
      };

      xhr.onabort = () => {
        endWrite();
        reject(new Error('Storage upload aborted'));
      };

      xhr.ontimeout = () => {
        endWrite();
        reject(new Error('Storage upload timed out'));
      };

      xhr.send(fileOrBlob);
    } catch (error) {
      endWrite();
      reject(error);
    }
  });
}
