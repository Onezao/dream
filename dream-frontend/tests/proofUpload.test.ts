/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_PROOF_FILES,
  MAX_PROOF_FILE_BYTES,
  PROOF_WEBP_QUALITIES,
  prepareProofUploadFile,
} from '../src/utils/proofUpload';

describe('prepareProofUploadFile & 5-view integration', () => {
  const origImage = global.Image;
  const origDocument = global.document;
  const origUrl = global.URL;

  let lastCanvas: { width: number; height: number };
  let toBlobCalls: Array<{ type: string; quality: number }>;
  let mockImageDims: { width: number; height: number };
  let nextBlobSizes: number[];
  let nextBlobType: string;
  let shouldFailDecode: boolean;
  let shouldReturnNullBlob: boolean;

  beforeEach(() => {
    mockImageDims = { width: 2048, height: 1024 };
    nextBlobSizes = [48_000];
    nextBlobType = 'image/webp';
    shouldFailDecode = false;
    shouldReturnNullBlob = false;
    toBlobCalls = [];
    lastCanvas = { width: 0, height: 0 };

    const mockCtx = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      drawImage: jest.fn(),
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
        if (shouldReturnNullBlob) {
          cb(null);
          return;
        }
        const size = nextBlobSizes.shift() ?? 24_000;
        cb(new Blob([new Uint8Array(size)], { type: nextBlobType }));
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
        createObjectURL: jest.fn(() => 'blob:mock-proof-url'),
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
  });

  it('passes through PDF <= 10MB unchanged and rejects PDF > 10MB', async () => {
    const validPdf = new File([new Uint8Array(1024)], 'receipt.pdf', {
      type: 'application/pdf',
    });
    const result = await prepareProofUploadFile(validPdf);
    expect(result).toBe(validPdf);

    const oversizedPdf = new File(
      [new Uint8Array(MAX_PROOF_FILE_BYTES + 1)],
      'huge.pdf',
      { type: 'application/pdf' }
    );
    await expect(prepareProofUploadFile(oversizedPdf)).rejects.toThrow('10MB');
  });

  it('scales image down to max 1024px width, uses 0.85 -> 0.72 -> 0.58 quality ladder, and revokes object URL', async () => {
    mockImageDims = { width: 2048, height: 1024 };
    nextBlobSizes = [MAX_PROOF_FILE_BYTES + 100, 120_000];
    const pngFile = new File([new Uint8Array(500)], 'transfer.png', {
      type: 'image/png',
    });

    const out = await prepareProofUploadFile(pngFile);

    expect(out.type).toBe('image/webp');
    expect(out.name).toBe('transfer.webp');
    expect(out.size).toBe(120_000);
    expect(lastCanvas.width).toBe(1024);
    expect(lastCanvas.height).toBe(512);
    expect(toBlobCalls).toEqual([
      { type: 'image/webp', quality: PROOF_WEBP_QUALITIES[0] },
      { type: 'image/webp', quality: PROOF_WEBP_QUALITIES[1] },
    ]);
    expect(global.URL.revokeObjectURL as jest.Mock).toHaveBeenCalledWith(
      'blob:mock-proof-url'
    );
  });

  it('does not upscale images narrower than 1024px', async () => {
    mockImageDims = { width: 640, height: 480 };
    const jpegFile = new File([new Uint8Array(500)], 'small.jpg', {
      type: 'image/jpeg',
    });

    const out = await prepareProofUploadFile(jpegFile);

    expect(out.type).toBe('image/webp');
    expect(lastCanvas.width).toBe(640);
    expect(lastCanvas.height).toBe(480);
  });

  it('falls back to original JPEG/PNG when WebP encoding is unavailable or fails', async () => {
    shouldReturnNullBlob = true;
    const jpegFile = new File([new Uint8Array(2048)], 'receipt.jpg', {
      type: 'image/jpeg',
    });

    const fallbackOut = await prepareProofUploadFile(jpegFile);
    expect(fallbackOut).toBe(jpegFile);

    // Also falls back if browser returns non-webp blob (e.g. image/png)
    shouldReturnNullBlob = false;
    nextBlobType = 'image/png';
    const pngFile = new File([new Uint8Array(2048)], 'receipt.png', {
      type: 'image/png',
    });
    const nonWebpFallback = await prepareProofUploadFile(pngFile);
    expect(nonWebpFallback).toBe(pngFile);

    // Rejects fallback if original image > 10MB
    shouldFailDecode = true;
    const hugeJpeg = new File(
      [new Uint8Array(MAX_PROOF_FILE_BYTES + 1)],
      'huge.jpg',
      { type: 'image/jpeg' }
    );
    await expect(prepareProofUploadFile(hugeJpeg)).rejects.toThrow('10MB');
  });

  it('rejects unsupported file formats', async () => {
    const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await expect(prepareProofUploadFile(txtFile)).rejects.toThrow('Unsupported');
  });

  it('wires prepareProofUploadFile into all 5 proof-uploading views and enforces MAX_PROOF_FILES=5', () => {
    expect(MAX_PROOF_FILES).toBe(5);
    const viewFiles = [
      'src/components/orders/OrderDeductionSheet.vue',
      'src/views/finance/TransferOrderDetailView.vue',
      'src/views/finance/SalaryReportDetailView.vue',
      'src/views/orders/OrderCreateView.vue',
      'src/views/orders/OrderDetailView.vue',
    ];
    for (const rel of viewFiles) {
      const content = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf-8');
      expect(content).toContain('prepareProofUploadFile');
      expect(content).not.toContain('<style');
    }

    const multiProofViews = [
      'src/components/orders/OrderDeductionSheet.vue',
      'src/views/finance/TransferOrderDetailView.vue',
      'src/views/orders/OrderCreateView.vue',
      'src/views/orders/OrderDetailView.vue',
    ];
    for (const rel of multiProofViews) {
      const content = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf-8');
      expect(content).toContain('MAX_PROOF_FILES');
      expect(content).toContain("t('m5.proofMaxFiveError')");
    }
  });
});
