/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  FILE_BIZ_POLICY_MAP,
  FileBizType,
  FileStorageService,
} from '../../src/modules/shared/index.js';

describe('FileStorageService (Unit Tests)', () => {
  const storageConfig = {
    publicBucket: 'dream-public-bucket',
    privateBucket: 'dream-private-bucket',
    region: 'auto',
    endpoint: 'https://r2.example.com',
    publicDomain: 'https://st.topee.top/',
    forcePathStyle: true,
    accessKeyId: 'test-ak',
    secretAccessKey: 'test-sk',
  };

  const mockS3Client = {} as S3Client;

  it.each(Object.keys(FILE_BIZ_POLICY_MAP) as FileBizType[])(
    'should enforce bucket isolation, prefix, MIME and size limits for bizType=%s',
    async (bizType) => {
      const policy = FILE_BIZ_POLICY_MAP[bizType];
      const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/put');

      const service = new FileStorageService({
        storageConfig,
        s3Client: mockS3Client,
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
        ? storageConfig.privateBucket
        : storageConfig.publicBucket;

      expect(dto.uploadUrl).toBe('https://signed.example.com/put');
      expect(dto.isPrivate).toBe(expectedPrivate);
      expect(dto.expiresInSeconds).toBe(300);
      expect(dto.key.startsWith(`${policy.keyPrefix}/2026/12/01/`)).toBe(true);

      if (expectedPrivate) {
        expect(dto.publicUrl).toBeNull();
      } else {
        expect(dto.publicUrl).toBe(`https://st.topee.top/${dto.key}`);
      }

      const [, command, options] = getSignedUrlMock.mock.calls[0];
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

  it('should generate 180s GetObject signed URL from privateBucket and reject non-private keys', async () => {
    const getSignedUrlMock = jest.fn().mockResolvedValue('https://signed.example.com/get');
    const assertCanReadMock = jest.fn().mockResolvedValue(undefined);

    const service = new FileStorageService({
      storageConfig,
      s3Client: mockS3Client,
      getSignedUrl: getSignedUrlMock,
      fileAccessGuard: { assertCanRead: assertCanReadMock },
    });

    const key = 'private/dream/orders/proofs/2026/12/01/abc123def456.pdf';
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

    const [, command, options] = getSignedUrlMock.mock.calls[0];
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input).toEqual({
      Bucket: storageConfig.privateBucket,
      Key: key,
    });
    expect(options).toEqual({ expiresIn: 180 });

    await expect(
      service.createPrivateReadUrl('dream/accounts/avatars/2026/12/01/abc.webp')
    ).rejects.toMatchObject({ statusCode: 400, errorCode: 'INVALID_PRIVATE_KEY' });
  });
});
