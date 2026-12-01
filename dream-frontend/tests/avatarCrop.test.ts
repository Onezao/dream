/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  AVATAR_SIZE_PX,
  TEACHER_PHOTO_MAX_WIDTH_PX,
  PROOF_IMAGE_MAX_WIDTH_PX,
  blobToDataUrl,
  compressImageToWebp,
  compressImageToWebpMaxWidth,
  cropImageToSquareWebp,
  resizeBlobToSquareWebp,
} from '../src/utils/avatarCrop';

describe('avatarCrop & WebP Compression Standards', () => {
  const origImage = global.Image;
  const origDocument = global.document;
  const origUrl = global.URL;
  const origFileReader = global.FileReader;

  let lastCanvas: { width: number; height: number };
  let drawImageCalls: Array<unknown[]>;
  let toBlobCalls: Array<{ type: string; quality: number }>;
  let mockImageDims: { width: number; height: number };
  let nextBlobSizes: number[];
  let shouldFailDecode: boolean;

  beforeEach(() => {
    mockImageDims = { width: 1600, height: 1200 };
    nextBlobSizes = [32_000];
    shouldFailDecode = false;
    drawImageCalls = [];
    toBlobCalls = [];
    lastCanvas = { width: 0, height: 0 };

    const mockCtx = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      drawImage: (...args: unknown[]) => {
        drawImageCalls.push(args);
      },
    };

    const canvasObj = {
      set width(v: number) {
        lastCanvas.width = v;
      },
      get width() {
        return lastCanvas.width;
      },
      set height(v: number) {
        lastCanvas.height = v;
      },
      get height() {
        return lastCanvas.height;
      },
      getContext: jest.fn(() => mockCtx),
      toBlob: jest.fn((cb: (b: Blob | null) => void, type: string, quality: number) => {
        toBlobCalls.push({ type, quality });
        const size = nextBlobSizes.shift() ?? 24_000;
        cb(new Blob([new Uint8Array(size)], { type }));
      }),
    };

    Object.defineProperty(global, 'document', {
      value: {
        createElement: jest.fn(() => canvasObj),
      },
      writable: true,
    });

    Object.defineProperty(global, 'URL', {
      value: {
        createObjectURL: jest.fn(() => 'blob:mock-object-url'),
        revokeObjectURL: jest.fn(),
      },
      writable: true,
    });

    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 0;
      naturalHeight = 0;
      width = 0;
      height = 0;

      set src(_val: string) {
        if (shouldFailDecode) {
          Promise.resolve().then(() => this.onerror?.());
          return;
        }
        this.naturalWidth = mockImageDims.width;
        this.naturalHeight = mockImageDims.height;
        this.width = mockImageDims.width;
        this.height = mockImageDims.height;
        Promise.resolve().then(() => this.onload?.());
      }
    }

    Object.defineProperty(global, 'Image', {
      value: MockImage,
      writable: true,
    });
  });

  afterAll(() => {
    global.Image = origImage;
    global.document = origDocument;
    global.URL = origUrl;
    global.FileReader = origFileReader;
  });

  it('locks canonical dimensions: 256px avatar, 768px teacher photo, 1024px proof', () => {
    expect(AVATAR_SIZE_PX).toBe(256);
    expect(TEACHER_PHOTO_MAX_WIDTH_PX).toBe(768);
    expect(PROOF_IMAGE_MAX_WIDTH_PX).toBe(1024);
  });

  it('resizeBlobToSquareWebp resizes cropped avatar to 256x256 image/webp and revokes object URL', async () => {
    mockImageDims = { width: 900, height: 900 };
    const input = new Blob([new Uint8Array(100)], { type: 'image/webp' });

    const out = await resizeBlobToSquareWebp(input);

    expect(out.type).toBe('image/webp');
    expect(lastCanvas.width).toBe(256);
    expect(lastCanvas.height).toBe(256);
    expect(toBlobCalls[0]).toEqual({ type: 'image/webp', quality: 0.88 });
    expect((global.URL.revokeObjectURL as jest.Mock)).toHaveBeenCalledWith('blob:mock-object-url');
  });

  it('cropImageToSquareWebp steps down WebP quality when exceeding byte limit', async () => {
    mockImageDims = { width: 1000, height: 500 };
    nextBlobSizes = [3 * 1024 * 1024, 150_000];
    const file = new Blob([new Uint8Array(50)], { type: 'image/png' }) as File;

    const out = await cropImageToSquareWebp(file);

    expect(out.size).toBe(150_000);
    expect(toBlobCalls).toEqual([
      { type: 'image/webp', quality: 0.88 },
      { type: 'image/webp', quality: 0.72 },
    ]);
    // Centered 500x500 crop from 1000x500 -> sx=250, sy=0
    expect(drawImageCalls[0]?.slice(1)).toEqual([250, 0, 500, 500, 0, 0, 256, 256]);
  });

  it('compressImageToWebp scales teacher gallery photo down to 768px width while preserving aspect ratio and avoids upscaling small images', async () => {
    mockImageDims = { width: 1536, height: 1024 };
    const largePhoto = new Blob([new Uint8Array(100)], { type: 'image/jpeg' });
    await compressImageToWebp(largePhoto);
    expect(lastCanvas.width).toBe(768);
    expect(lastCanvas.height).toBe(512);

    mockImageDims = { width: 640, height: 480 };
    const smallPhoto = new Blob([new Uint8Array(100)], { type: 'image/jpeg' });
    await compressImageToWebp(smallPhoto);
    expect(lastCanvas.width).toBe(640);
    expect(lastCanvas.height).toBe(480);
  });

  it('compressImageToWebp scales a wide proof (2048x1024) to 1024x512 with PROOF_IMAGE_MAX_WIDTH_PX', async () => {
    mockImageDims = { width: 2048, height: 1024 };
    const proof = new Blob([new Uint8Array(120)], { type: 'image/png' });

    const out = await compressImageToWebp(proof, { maxWidth: PROOF_IMAGE_MAX_WIDTH_PX });

    expect(out.type).toBe('image/webp');
    expect(lastCanvas.width).toBe(1024);
    expect(lastCanvas.height).toBe(512);
    expect(drawImageCalls[0]?.slice(1)).toEqual([0, 0, 1024, 512]);
  });

  it('rejects with IMAGE_DECODE_FAILED and revokes object URL when image decoding fails', async () => {
    shouldFailDecode = true;
    const corrupt = new Blob([new Uint8Array(16)], { type: 'image/png' });

    await expect(resizeBlobToSquareWebp(corrupt)).rejects.toThrow('IMAGE_DECODE_FAILED');
    expect((global.URL.revokeObjectURL as jest.Mock)).toHaveBeenCalledWith('blob:mock-object-url');
  });

  it('rejects with IMAGE_SIZE_EXCEEDED when all 3 quality steps exceed maxBytes', async () => {
    mockImageDims = { width: 800, height: 800 };
    nextBlobSizes = [300_000, 250_000, 210_000];
    const input = new Blob([new Uint8Array(64)], { type: 'image/png' });

    await expect(resizeBlobToSquareWebp(input, AVATAR_SIZE_PX, 200_000)).rejects.toThrow(
      'IMAGE_SIZE_EXCEEDED'
    );
    expect(toBlobCalls).toEqual([
      { type: 'image/webp', quality: 0.88 },
      { type: 'image/webp', quality: 0.72 },
      { type: 'image/webp', quality: 0.56 },
    ]);
  });

  it('blobToDataUrl reads a Blob via FileReader and rejects on onerror', async () => {
    let shouldFailRead = false;
    class MockFileReader {
      result: string | ArrayBuffer | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      readAsDataURL(_blob: Blob) {
        if (shouldFailRead) {
          Promise.resolve().then(() => this.onerror?.());
          return;
        }
        this.result = 'data:image/webp;base64,UklGRg==';
        Promise.resolve().then(() => this.onload?.());
      }
    }

    Object.defineProperty(global, 'FileReader', {
      value: MockFileReader,
      writable: true,
    });

    const blob = new Blob([new Uint8Array(16)], { type: 'image/webp' });
    await expect(blobToDataUrl(blob)).resolves.toBe('data:image/webp;base64,UklGRg==');

    shouldFailRead = true;
    await expect(blobToDataUrl(blob)).rejects.toThrow('BLOB_READ_FAILED');
  });

  it('compressImageToWebpMaxWidth resizes proportionally to maxWidthPx and revokes object URL in finally', async () => {
    mockImageDims = { width: 3200, height: 1600 };
    const largeFile = new File([new Uint8Array(64)], 'large.png', { type: 'image/png' });

    const out = await compressImageToWebpMaxWidth(
      largeFile,
      TEACHER_PHOTO_MAX_WIDTH_PX,
      1024 * 1024
    );

    expect(out.type).toBe('image/webp');
    expect(lastCanvas.width).toBe(TEACHER_PHOTO_MAX_WIDTH_PX);
    expect(lastCanvas.height).toBe(384);
    expect((URL.revokeObjectURL as jest.Mock)).toHaveBeenCalledWith('blob:mock-object-url');
  });
});
