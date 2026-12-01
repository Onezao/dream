/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const AVATAR_SIZE_PX = 256;
export const TEACHER_PHOTO_MAX_WIDTH_PX = 768;
export const PROOF_IMAGE_MAX_WIDTH_PX = 1024;
export const MAX_AVATAR_WEBP_BYTES = 2 * 1024 * 1024;
export const MAX_GALLERY_WEBP_BYTES = 1024 * 1024;

const WEBP_QUALITY_STEPS = [0.88, 0.72, 0.56] as const;

async function decodeImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
      el.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function encodeCanvasToWebp(
  canvas: HTMLCanvasElement,
  maxBytes: number,
  qualities: readonly number[] = WEBP_QUALITY_STEPS
): Promise<Blob> {
  for (const quality of qualities) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((res) => resolve(res), 'image/webp', quality)
    );
    if (blob && blob.size <= maxBytes) {
      return blob;
    }
  }
  throw new Error('IMAGE_SIZE_EXCEEDED');
}

/**
 * 将已裁切的 1:1 图片 Blob 统一缩放并压缩为固定尺寸（默认 256x256）的 image/webp Blob
 */
export async function resizeBlobToSquareWebp(
  source: Blob,
  sizePx = AVATAR_SIZE_PX,
  maxBytes = MAX_AVATAR_WEBP_BYTES
): Promise<Blob> {
  const img = await decodeImageFromBlob(source);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const side = Math.min(srcW, srcH);
  const sx = Math.max(0, Math.floor((srcW - side) / 2));
  const sy = Math.max(0, Math.floor((srcH - side) / 2));

  const canvas = document.createElement('canvas');
  canvas.width = sizePx;
  canvas.height = sizePx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, side, side, 0, 0, sizePx, sizePx);

  return encodeCanvasToWebp(canvas, maxBytes);
}

/**
 * 浏览器端自动居中 1:1 裁切并压缩输出为指定尺寸（默认 256x256）的 image/webp Blob
 */
export async function cropImageToSquareWebp(
  file: File,
  sizePx = AVATAR_SIZE_PX,
  maxBytes = MAX_AVATAR_WEBP_BYTES
): Promise<Blob> {
  return resizeBlobToSquareWebp(file, sizePx, maxBytes);
}

/**
 * 保留原始纵横比，按最大宽度（如教师风采照 768px / 凭证 1024px）等比缩放导出 image/webp
 */
export async function compressImageToWebp(
  file: Blob,
  options: {
    maxWidth?: number;
    maxBytes?: number;
    qualities?: readonly number[];
  } = {}
): Promise<Blob> {
  const maxWidth = options.maxWidth ?? TEACHER_PHOTO_MAX_WIDTH_PX;
  const maxBytes = options.maxBytes ?? MAX_GALLERY_WEBP_BYTES;
  const qualities = options.qualities ?? [0.82, 0.72, 0.58];

  const img = await decodeImageFromBlob(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const scale = srcW > maxWidth ? maxWidth / srcW : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('CANVAS_UNAVAILABLE');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetW, targetH);

  return encodeCanvasToWebp(canvas, maxBytes, qualities);
}

/**
 * 按最大宽度（如教师风采照/课件样例 768px、凭证 1024px）等比缩放导出 image/webp，
 * 不在缩放前拒绝大图原件，并通过 decodeImageFromBlob 在 finally 中释放 Object URL。
 */
export async function compressImageToWebpMaxWidth(
  file: Blob,
  maxWidthPx = TEACHER_PHOTO_MAX_WIDTH_PX,
  maxBytes = MAX_GALLERY_WEBP_BYTES
): Promise<Blob> {
  return compressImageToWebp(file, {
    maxWidth: maxWidthPx,
    maxBytes,
  });
}

/**
 * 将 Blob 转为 Data URL，供表单就地预览或内联提交使用
 */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('BLOB_READ_FAILED'));
      }
    };
    reader.onerror = () => reject(new Error('BLOB_READ_FAILED'));
    reader.readAsDataURL(blob);
  });
}
