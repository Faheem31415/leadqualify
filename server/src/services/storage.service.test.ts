import { beforeEach, describe, expect, it, vi } from 'vitest';

const storageMocks = vi.hoisted(() => ({
  send: vi.fn(),
  sign: vi.fn(),
}));

vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aws-sdk/client-s3')>();
  return {
    ...actual,
    S3Client: class {
      send = storageMocks.send;
    },
  };
});

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: storageMocks.sign,
}));

import { storageService } from './storage.service.js';

describe('S3-compatible upload signing', () => {
  beforeEach(() => {
    storageMocks.send.mockReset().mockResolvedValue({});
    storageMocks.sign.mockReset().mockResolvedValue('https://storage.local/upload');
  });

  it('signs the declared content length with the PutObject request', async () => {
    await storageService.getPresignedUploadUrl('campaigns/test/leads.csv', 'text/csv', 1234);

    expect(storageMocks.sign).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        input: expect.objectContaining({
          ContentType: 'text/csv',
          ContentLength: 1234,
        }),
      }),
      expect.objectContaining({
        signableHeaders: new Set(['content-length']),
      }),
    );
  });
});
