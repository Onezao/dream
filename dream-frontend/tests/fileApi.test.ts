/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  FileBizType,
  getPresignedUploadUrl,
  getPrivateReadUrl,
} from '../src/api/file';

describe('file API (getPresignedUploadUrl & getPrivateReadUrl)', () => {
  const origFetch = global.fetch;
  const origLocalStorage = (global as any).localStorage;

  beforeEach(() => {
    (global as any).localStorage = {
      getItem: jest.fn((key: string) => (key === 'access_token' ? 'mock-jwt-token' : null)),
    };
  });

  afterEach(() => {
    global.fetch = origFetch;
    (global as any).localStorage = origLocalStorage;
    jest.clearAllMocks();
  });

  it('supports all 13 FileBizType values and application/pdf contentType', async () => {
    const allBizTypes: FileBizType[] = [
      'account_avatar',
      'student_avatar',
      'student_classin_qr',
      'teacher_photo',
      'teacher_video',
      'courseware_cover',
      'courseware_sample',
      'teacher_classin_qr',
      'monitor_wechat_qr',
      'order_payment_proof',
      'refund_proof',
      'transfer_proof',
      'salary_payout_proof',
    ];

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          uploadUrl: 'https://s3.example.com/put',
          key: 'private/dream/orders/proofs/2026/12/01/abc.pdf',
          isPrivate: true,
          publicUrl: null,
          expiresInSeconds: 300,
        },
      }),
    }) as unknown as typeof fetch;

    for (const bizType of allBizTypes) {
      const contentType = bizType === 'order_payment_proof' ? 'application/pdf' : 'image/webp';
      const result = await getPresignedUploadUrl({
        bizType,
        contentType,
        fileSizeBytes: 2048,
      });
      expect(result.uploadUrl).toBe('https://s3.example.com/put');
    }

    expect(global.fetch).toHaveBeenCalledTimes(allBizTypes.length);
    const pdfCall = (global.fetch as jest.Mock).mock.calls.find((call) =>
      String(call[1]?.body).includes('application/pdf')
    );
    expect(pdfCall).toBeDefined();
    expect(pdfCall[0]).toBe('/api/dream/v1/files/upload-url');
    expect(pdfCall[1].headers.Authorization).toBe('Bearer mock-jwt-token');
  });

  it('calls POST /api/dream/v1/files/read-url for getPrivateReadUrl', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          readUrl: 'https://s3-private.example.com/get',
          key: 'private/dream/transfers/proofs/2026/12/01/proof.webp',
          expiresInSeconds: 180,
        },
      }),
    }) as unknown as typeof fetch;

    const result = await getPrivateReadUrl({
      key: 'private/dream/transfers/proofs/2026/12/01/proof.webp',
      resourceType: 'transfer_order',
      resourceId: 'trf000000001',
    });

    expect(global.fetch).toHaveBeenCalledWith('/api/dream/v1/files/read-url', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock-jwt-token',
      },
      body: JSON.stringify({
        key: 'private/dream/transfers/proofs/2026/12/01/proof.webp',
        resourceType: 'transfer_order',
        resourceId: 'trf000000001',
      }),
    });
    expect(result.readUrl).toBe('https://s3-private.example.com/get');
    expect(result.expiresInSeconds).toBe(180);
  });

  it('throws resolved error message when getPrivateReadUrl returns 403', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({
        code: 'FORBIDDEN',
        error: 'Access to private file is forbidden',
      }),
    }) as unknown as typeof fetch;

    await expect(
      getPrivateReadUrl({
        key: 'private/dream/transfers/proofs/2026/12/01/proof.webp',
        resourceType: 'transfer_order',
        resourceId: 'trf000000001',
      })
    ).rejects.toThrow();
  });
});
