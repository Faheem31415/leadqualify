import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Readable } from 'node:stream';
import { env } from '../lib/env.js';

export interface StorageService {
  getPresignedUploadUrl(
    key: string,
    contentType: string,
    contentLength: number,
    expiresInSeconds?: number,
  ): Promise<string>;
  getPresignedDownloadUrl(key: string, expiresInSeconds?: number): Promise<string>;
  getObjectStream(key: string): Promise<Readable>;
  getObjectBuffer(key: string): Promise<Buffer>;
  getObjectSize(key: string): Promise<number>;
  uploadBufferOrStream(
    key: string,
    body: PutObjectCommandInput['Body'],
    contentType: string,
  ): Promise<string>;
  uploadStreamMultipart(key: string, body: Readable, contentType: string): Promise<string>;
  extractKeyFromUrl(fileUrlOrKey: string): string;
}

class S3StorageService implements StorageService {
  private readonly client: S3Client;
  private readonly bucket: string;
  private bucketEnsured = false;

  constructor() {
    this.bucket = env.STORAGE_BUCKET;
    this.client = new S3Client({
      region: env.STORAGE_REGION,
      endpoint: env.STORAGE_ENDPOINT || undefined,
      forcePathStyle: env.STORAGE_FORCE_PATH_STYLE ?? Boolean(env.STORAGE_ENDPOINT),
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: env.STORAGE_ACCESS_KEY_ID,
        secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
      },
    });
  }

  private async ensureBucketExists(): Promise<void> {
    if (this.bucketEnsured || !env.STORAGE_ENDPOINT) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketEnsured = true;
    } catch {
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        this.bucketEnsured = true;
      } catch {
        // Ignore if bucket already exists or IAM lacks CreateBucket permission
      }
    }
  }

  async getPresignedUploadUrl(
    key: string,
    contentType: string,
    contentLength: number,
    expiresInSeconds = 900,
  ): Promise<string> {
    await this.ensureBucketExists();
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: contentLength,
    });
    return getSignedUrl(this.client, command, {
      expiresIn: expiresInSeconds,
      signableHeaders: new Set(['content-length']),
    });
  }

  async getPresignedDownloadUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  async getObjectStream(key: string): Promise<Readable> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    const response = await this.client.send(command);
    if (!response.Body) {
      throw new Error(`Object body empty for key: ${key}`);
    }
    if (response.Body instanceof Readable) {
      return response.Body;
    }
    // Web ReadableStream fallback in Node 18+
    return Readable.fromWeb(response.Body as never);
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const stream = await this.getObjectStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async getObjectSize(key: string): Promise<number> {
    const response = await this.client.send(new HeadObjectCommand({
      Bucket: this.bucket,
      Key: key,
    }));
    if (response.ContentLength === undefined) {
      throw new Error(`Object storage did not return a size for key: ${key}`);
    }
    return response.ContentLength;
  }

  async uploadBufferOrStream(
    key: string,
    body: PutObjectCommandInput['Body'],
    contentType: string,
  ): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    });
    await this.client.send(command);
    return key;
  }

  async uploadStreamMultipart(key: string, body: Readable, contentType: string): Promise<string> {
    const created = await this.client.send(new CreateMultipartUploadCommand({
      Bucket: this.bucket, Key: key, ContentType: contentType,
    }));
    if (!created.UploadId) throw new Error('Object storage did not return a multipart upload ID');

    const parts: Array<{ ETag?: string; PartNumber: number }> = [];
    const partSize = 8 * 1024 * 1024;
    let partNumber = 1;
    let pendingChunks: Buffer[] = [];
    let pendingBytes = 0;

    const uploadPart = async (chunk: Buffer): Promise<void> => {
      const result = await this.client.send(new UploadPartCommand({
        Bucket: this.bucket, Key: key, UploadId: created.UploadId,
        PartNumber: partNumber, Body: chunk,
      }));
      parts.push({ ETag: result.ETag, PartNumber: partNumber });
      partNumber += 1;
    };

    try {
      for await (const value of body) {
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
        pendingChunks.push(chunk);
        pendingBytes += chunk.length;
        while (pendingBytes >= partSize) {
          const combined = Buffer.concat(pendingChunks, pendingBytes);
          const part = combined.subarray(0, partSize);
          const remainder = combined.subarray(partSize);
          pendingChunks = remainder.length ? [remainder] : [];
          pendingBytes = remainder.length;
          await uploadPart(part);
        }
      }
      if (pendingBytes > 0 || parts.length === 0) {
        await uploadPart(Buffer.concat(pendingChunks, pendingBytes));
      }
      await this.client.send(new CompleteMultipartUploadCommand({
        Bucket: this.bucket, Key: key, UploadId: created.UploadId,
        MultipartUpload: { Parts: parts },
      }));
      return key;
    } catch (error) {
      await this.client.send(new AbortMultipartUploadCommand({
        Bucket: this.bucket, Key: key, UploadId: created.UploadId,
      })).catch(() => undefined);
      throw error;
    }
  }

  extractKeyFromUrl(fileUrlOrKey: string): string {
    if (!fileUrlOrKey.startsWith('http://') && !fileUrlOrKey.startsWith('https://')) {
      return fileUrlOrKey;
    }
    try {
      const url = new URL(fileUrlOrKey);
      const pathname = url.pathname.replace(/^\/+/, '');
      if (pathname.startsWith(`${this.bucket}/`)) {
        return pathname.slice(this.bucket.length + 1);
      }
      return pathname;
    } catch {
      return fileUrlOrKey;
    }
  }
}

export const storageService: StorageService = new S3StorageService();
