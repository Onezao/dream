/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  DualBucketFileStorageConfig,
  FILE_BIZ_POLICY_MAP,
  FileBizType,
  FileStorageService,
  normalizeS3Endpoint,
} from '../../src/modules/shared/index.js';

describe('FileStorageService (Unit Tests)', () => {
  const storageConfig: DualBucketFileStorageConfig = {
    public: {
      bucket: 'dream-public-bucket',
      region: 'ap-beijing',
      endpoint: 'https://cos.ap-beijing.myqcloud.com',
      publicDomain: 'https://st.topee.top/',
      forcePathStyle: false,
      accessKeyId: 'public-ak',
      secretAccessKey: 'public-sk',
    },
    private: {
      bucket: 'dream-private-bucket',
      region: 'ap-guangzhou',
      endpoint: 'https://cos.ap-guangzhou.myqcloud.com',
      forcePathStyle: false,
      accessKeyId: 'private-ak',
      secretAccessKey: 'private-sk',
    },
  };

  const mockPublicS3Client = { tag: 'public-client' } as unknown as S3Client;
  const mockPrivateS3Client = { tag: 'private-client' } as unknown as S3Client;

  it.each(Object.keys(FILE_BIZ_POLICY_MAP) as FileBizType[])(
    'should enforce bucket isolation, prefix, MIME and size limits for bizType=%s',
    async (bizType) => {
      const policy = FILE_BIZ_POLICY_MAP[bizType];
      const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/put');

      const service = new FileStorageService({
        storageConfig,
        publicS3Client: mockPublicS3Client,
        privateS3Client: mockPrivateS3Client,
        getSignedUrl: getSignedUrlMock,
        now: () => new Date('2026-12-01T08:00:00Z'),
      });

      const validMime = policy.allowedMimeTypes[0];
      const dto = await service.createUploadUrl('acc000000001', {
        bizType,
        contentType: validMime,
        fileSizeBytes: policy.maxSizeBytes,
      });

      const expectedPrivate = policy.visibility === 'private';
      const expectedBucket = expectedPrivate
        ? storageConfig.private!.bucket
        : storageConfig.public.bucket;
      const expectedClient = expectedPrivate ? mockPrivateS3Client : mockPublicS3Client;

      expect(dto.uploadUrl).toBe('https://signed.example.com/put');
      expect(dto.isPrivate).toBe(expectedPrivate);
      expect(dto.expiresInSeconds).toBe(300);
      expect(dto.key.startsWith(`${policy.keyPrefix}/202612/01/`)).toBe(true);

      if (expectedPrivate) {
        expect(dto.publicUrl).toBeNull();
      } else {
        expect(dto.publicUrl).toBe(`https://st.topee.top/${dto.key}`);
      }

      const [clientArg, command, options] = getSignedUrlMock.mock.calls[0];
      expect(clientArg).toBe(expectedClient);
      expect(command).toBeInstanceOf(PutObjectCommand);
      expect(command.input).toEqual({
        Bucket: expectedBucket,
        Key: dto.key,
        ContentType: validMime,
      });
      expect(options).toEqual({ expiresIn: 300 });

      // Reject unsupported MIME
      await expect(
        service.createUploadUrl('acc000000001', {
          bizType,
          contentType: 'application/x-msdownload',
          fileSizeBytes: 1024,
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'UNSUPPORTED_FILE_TYPE' });

      // Reject oversized file
      await expect(
        service.createUploadUrl('acc000000001', {
          bizType,
          contentType: validMime,
          fileSizeBytes: policy.maxSizeBytes + 1,
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'FILE_SIZE_EXCEEDED' });
    }
  );

  it('should isolate cross-region S3Client instances between ap-beijing public and ap-guangzhou private buckets', async () => {
    const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/cross-region');
    const service = new FileStorageService({
      storageConfig: {
        public: {
          bucket: 'dream-public-1252740990',
          region: 'ap-beijing',
          endpoint: 'https://dream-public-1252740990.cos.ap-beijing.myqcloud.com/',
          publicDomain: 'https://st.topee.top',
          forcePathStyle: false,
          accessKeyId: 'beijing-ak',
          secretAccessKey: 'beijing-sk',
        },
        private: {
          bucket: 'dream-private-1252740990',
          region: 'ap-guangzhou',
          endpoint: 'https://dream-private-1252740990.cos.ap-guangzhou.myqcloud.com/',
          forcePathStyle: false,
          accessKeyId: 'guangzhou-ak',
          secretAccessKey: 'guangzhou-sk',
        },
      },
      getSignedUrl: getSignedUrlMock,
      now: () => new Date('2026-12-01T08:00:00Z'),
    });

    await service.createUploadUrl('acc000000001', {
      bizType: 'account_avatar',
      contentType: 'image/webp',
      fileSizeBytes: 1024,
    });

    await service.createUploadUrl('acc000000001', {
      bizType: 'order_payment_proof',
      contentType: 'application/pdf',
      fileSizeBytes: 2048,
    });

    await service.createPrivateReadUrl('private/dream/orders/proofs/202612/01/abc123def456.pdf');

    expect(getSignedUrlMock).toHaveBeenCalledTimes(3);
    const publicClient = getSignedUrlMock.mock.calls[0][0] as S3Client;
    const privateUploadClient = getSignedUrlMock.mock.calls[1][0] as S3Client;
    const privateReadClient = getSignedUrlMock.mock.calls[2][0] as S3Client;

    expect(publicClient).not.toBe(privateUploadClient);
    expect(privateUploadClient).toBe(privateReadClient);
    await expect(publicClient.config.region()).resolves.toBe('ap-beijing');
    await expect(privateUploadClient.config.region()).resolves.toBe('ap-guangzhou');

    const publicEndpoint = await publicClient.config.endpoint?.();
    const privateEndpoint = await privateUploadClient.config.endpoint?.();
    expect(publicEndpoint?.hostname).toBe('cos.ap-beijing.myqcloud.com');
    expect(privateEndpoint?.hostname).toBe('cos.ap-guangzhou.myqcloud.com');
  });

  it('normalizeS3Endpoint should strip bucket prefix when forcePathStyle=false and preserve path-style endpoints', () => {
    expect(normalizeS3Endpoint(undefined, 'dream-private', false)).toBeUndefined();
    expect(normalizeS3Endpoint('   ', 'dream-private', false)).toBeUndefined();
    expect(
      normalizeS3Endpoint(
        'https://dream-private-1252740990.cos.ap-guangzhou.myqcloud.com/',
        'dream-private-1252740990',
        false
      )
    ).toBe('https://cos.ap-guangzhou.myqcloud.com');
    expect(
      normalizeS3Endpoint(
        'https://dream-private-1252740990.cos.ap-guangzhou.myqcloud.com/',
        'dream-private-1252740990',
        true
      )
    ).toBe('https://dream-private-1252740990.cos.ap-guangzhou.myqcloud.com');
    expect(
      normalizeS3Endpoint('https://r2.example.com/s3/', 'dream-public', true)
    ).toBe('https://r2.example.com/s3');
  });

  it('should throw 500 STORAGE_BUCKET_CONFLICT when public.bucket equals private.bucket without allowSameBucketForTest', () => {
    expect(
      () =>
        new FileStorageService({
          storageConfig: {
            public: {
              bucket: 'shared-bucket',
              region: 'ap-beijing',
              publicDomain: 'https://st.topee.top',
            },
            private: {
              bucket: 'shared-bucket',
              region: 'ap-beijing',
            },
          },
        })
    ).toThrow(
      expect.objectContaining({
        statusCode: 500,
        errorCode: 'STORAGE_BUCKET_CONFLICT',
      })
    );

    expect(
      () =>
        new FileStorageService({
          storageConfig: {
            public: {
              bucket: 'shared-bucket',
              region: 'ap-beijing',
              publicDomain: 'https://st.topee.top',
            },
            private: {
              bucket: 'shared-bucket',
              region: 'ap-beijing',
            },
            allowSameBucketForTest: true,
          },
        })
    ).not.toThrow();
  });

  it('should generate 180s GetObject signed URL from privateBucket and reject non-private keys', async () => {
    const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/get');
    const assertCanReadMock = jest.fn().mockResolvedValue(undefined);

    const service = new FileStorageService({
      storageConfig,
      publicS3Client: mockPublicS3Client,
      privateS3Client: mockPrivateS3Client,
      getSignedUrl: getSignedUrlMock,
      fileAccessGuard: { assertCanRead: assertCanReadMock },
    });

    const key = 'private/dream/orders/proofs/202612/01/abc123def456.pdf';
    const res = await service.createPrivateReadUrl(key, {
      actorAccountId: 'accParent001',
      resourceType: 'course_order',
      resourceId: 'ord000000001',
    });

    expect(res).toEqual({
      readUrl: 'https://signed.example.com/get',
      key,
      expiresInSeconds: 180,
    });
    expect(assertCanReadMock).toHaveBeenCalledWith({
      actorAccountId: 'accParent001',
      resourceType: 'course_order',
      resourceId: 'ord000000001',
      key,
    });

    const [clientArg, command, options] = getSignedUrlMock.mock.calls[0];
    expect(clientArg).toBe(mockPrivateS3Client);
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input).toEqual({
      Bucket: storageConfig.private!.bucket,
      Key: key,
    });
    expect(options).toEqual({ expiresIn: 180 });

    await expect(
      service.createPrivateReadUrl('dream/accounts/avatars/202612/01/abc.webp')
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'INVALID_PRIVATE_KEY' });
  });

  it('createPrivateReadUrl should fail closed with 403 FORBIDDEN when fileAccessGuard is injected and actor/resource fields are omitted', async () => {
    const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/get');
    const assertCanReadMock = jest.fn().mockResolvedValue(undefined);

    const service = new FileStorageService({
      storageConfig,
      privateS3Client: mockPrivateS3Client,
      getSignedUrl: getSignedUrlMock,
      fileAccessGuard: { assertCanRead: assertCanReadMock },
    });

    const key = 'private/dream/orders/proofs/202612/01/abc123def456.pdf';

    await expect(service.createPrivateReadUrl(key, {})).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN',
    });

    await expect(
      service.createPrivateReadUrl(key, {
        actorAccountId: 'accParent001',
        resourceType: 'course_order',
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN',
    });

    await expect(
      service.createPrivateReadUrl(key, {
        actorAccountId: 'accParent001',
        resourceId: 'ord000000001',
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN',
    });

    await expect(
      service.createPrivateReadUrl(key, {
        resourceType: 'course_order',
        resourceId: 'ord000000001',
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'FORBIDDEN',
    });

    expect(assertCanReadMock).not.toHaveBeenCalled();
    expect(getSignedUrlMock).not.toHaveBeenCalled();
  });

  it('student_classin_qr policy should require private image/webp <= 1MB and allow private read with guard', async () => {
    const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/qr');
    const assertCanReadMock = jest.fn().mockResolvedValue(undefined);

    const service = new FileStorageService({
      storageConfig,
      publicS3Client: mockPublicS3Client,
      privateS3Client: mockPrivateS3Client,
      getSignedUrl: getSignedUrlMock,
      fileAccessGuard: { assertCanRead: assertCanReadMock },
      now: () => new Date('2026-12-06T08:00:00Z'),
    });

    const uploadDto = await service.createUploadUrl('accParent001', {
      bizType: 'student_classin_qr',
      contentType: 'image/webp',
      fileSizeBytes: 1 * 1024 * 1024,
    });

    expect(uploadDto.isPrivate).toBe(true);
    expect(uploadDto.publicUrl).toBeNull();
    expect(uploadDto.key.startsWith('private/dream/students/qr/202612/06/')).toBe(true);
    expect(uploadDto.key.endsWith('.webp')).toBe(true);

    await expect(
      service.createUploadUrl('accParent001', {
        bizType: 'student_classin_qr',
        contentType: 'image/png',
        fileSizeBytes: 1024,
      })
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'UNSUPPORTED_FILE_TYPE' });

    await expect(
      service.createUploadUrl('accParent001', {
        bizType: 'student_classin_qr',
        contentType: 'image/webp',
        fileSizeBytes: 1 * 1024 * 1024 + 1,
      })
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'FILE_SIZE_EXCEEDED' });

    const readDto = await service.createPrivateReadUrl(uploadDto.key, {
      actorAccountId: 'accParent001',
      resourceType: 'student_classin_qr',
      resourceId: 'sp0000000001',
    });

    expect(readDto.readUrl).toBe('https://signed.example.com/qr');
    expect(assertCanReadMock).toHaveBeenCalledWith({
      actorAccountId: 'accParent001',
      resourceType: 'student_classin_qr',
      resourceId: 'sp0000000001',
      key: uploadDto.key,
    });
  });

  it('teacher_classin_qr policy should accept image/webp, image/png, and image/jpeg', async () => {
    const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/teacher-qr');
    const service = new FileStorageService({
      storageConfig,
      publicS3Client: mockPublicS3Client,
      privateS3Client: mockPrivateS3Client,
      getSignedUrl: getSignedUrlMock,
      now: () => new Date('2026-12-06T08:00:00Z'),
    });

    for (const contentType of ['image/webp', 'image/png', 'image/jpeg'] as const) {
      const dto = await service.createUploadUrl('accAdmin001', {
        bizType: 'teacher_classin_qr',
        contentType,
        fileSizeBytes: 512 * 1024,
      });
      expect(dto.isPrivate).toBe(true);
      expect(dto.publicUrl).toBeNull();
      expect(dto.key.startsWith('private/dream/teachers/qr/202612/06/')).toBe(true);
    }

    expect(getSignedUrlMock).toHaveBeenCalledTimes(3);
  });

  it('proof policies should accept image/webp, image/jpeg, image/png, and application/pdf up to 10MB', async () => {
    const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/proof');
    const service = new FileStorageService({
      storageConfig,
      publicS3Client: mockPublicS3Client,
      privateS3Client: mockPrivateS3Client,
      getSignedUrl: getSignedUrlMock,
      now: () => new Date('2026-12-06T08:00:00Z'),
    });

    const proofBizTypes: FileBizType[] = [
      'order_payment_proof',
      'refund_proof',
      'transfer_proof',
      'salary_payout_proof',
    ];
    const allowedMimes = ['image/webp', 'image/jpeg', 'image/png', 'application/pdf'] as const;

    for (const bizType of proofBizTypes) {
      expect(FILE_BIZ_POLICY_MAP[bizType].maxSizeBytes).toBe(10 * 1024 * 1024);
      for (const contentType of allowedMimes) {
        const dto = await service.createUploadUrl('accAdmin001', {
          bizType,
          contentType,
          fileSizeBytes: 10 * 1024 * 1024,
        });
        expect(dto.isPrivate).toBe(true);
      }
    }

    expect(getSignedUrlMock).toHaveBeenCalledTimes(proofBizTypes.length * allowedMimes.length);
  });
});
