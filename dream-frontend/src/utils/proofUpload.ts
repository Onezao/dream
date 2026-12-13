/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { compressImageToWebp, PROOF_IMAGE_MAX_WIDTH_PX } from './avatarCrop';

export const MAX_PROOF_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PROOF_FILES = 5;
export const PROOF_WEBP_QUALITIES = [0.85, 0.72, 0.58] as const;

const FALLBACK_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function replaceExtensionWithWebp(fileName: string): string {
  const trimmed = fileName.trim();
  if (!trimmed) return 'proof.webp';
  const base = trimmed.replace(/\.[^/.]+$/, '');
  return `${base || 'proof'}.webp`;
}

/**
 * 预处理凭证上传文件：
 * - PDF 仅校验 10MB 上限并原样透传
 * - 图片经 Canvas 等比缩放到最大宽 1024px（不放大）并按 0.85 -> 0.72 -> 0.58 阶梯压缩为 image/webp
 * - 若浏览器 Canvas 不支持 WebP 或编码异常，则回退为原始 JPEG/PNG（校验 10MB 上限）
 */
export async function prepareProofUploadFile(file: File): Promise<File> {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PROOF_FILE_BYTES) {
      throw new Error('PDF proof file exceeds 10MB limit');
    }
    return file;
  }

  if (!FALLBACK_IMAGE_TYPES.has(file.type)) {
    throw new Error('Unsupported proof file format. Please upload JPG, PNG, WebP, or PDF.');
  }

  try {
    const webpBlob = await compressImageToWebp(file, {
      maxWidth: PROOF_IMAGE_MAX_WIDTH_PX,
      maxBytes: MAX_PROOF_FILE_BYTES,
      qualities: PROOF_WEBP_QUALITIES,
    });
    if (webpBlob.type !== 'image/webp') {
      throw new Error('WEBP_ENCODE_UNSUPPORTED');
    }
    return new File([webpBlob], replaceExtensionWithWebp(file.name), {
      type: 'image/webp',
    });
  } catch {
    if (file.size > MAX_PROOF_FILE_BYTES) {
      throw new Error('Proof file exceeds 10MB limit');
    }
    return file;
  }
}
