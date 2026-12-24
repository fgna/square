import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand, GetObjectCommandOutput } from '@aws-sdk/client-s3';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Objects under this prefix are lesson files, recordings and the like. The API
 * hands them out itself, against a signed link; the bucket must not be public here.
 */
export const PRIVATE_PREFIX = 'private';

@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private client: S3Client | null = null;
  private bucket: string;
  private publicUrl: string;
  private useLocal: boolean;
  private localDir: string;

  constructor() {
    const endpoint = process.env.S3_ENDPOINT;
    const region = process.env.S3_REGION || 'us-east-1';
    this.bucket = process.env.S3_BUCKET || 'uploads';
    this.publicUrl = process.env.S3_PUBLIC_URL || '';
    this.localDir = path.join(process.cwd(), 'uploads');

    if (endpoint && process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY) {
      this.useLocal = false;
      this.client = new S3Client({
        endpoint,
        region,
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY!,
          secretAccessKey: process.env.S3_SECRET_KEY!,
        },
        forcePathStyle: true,
      });
      this.logger.log(`S3 configured: ${endpoint}/${this.bucket}`);
    } else {
      this.useLocal = true;
      if (!fs.existsSync(this.localDir)) {
        fs.mkdirSync(this.localDir, { recursive: true });
      }
      this.logger.log('S3 not configured, using local disk storage');
    }
  }

  /**
   * SEC-033: Validate that a resolved file path stays within localDir.
   * Prevents path traversal attacks via crafted keys containing "../".
   */
  private validateLocalPath(key: string): string {
    const resolved = path.resolve(this.localDir, key);
    const normalizedBase = path.resolve(this.localDir);
    if (!resolved.startsWith(normalizedBase + path.sep) && resolved !== normalizedBase) {
      throw new BadRequestException('Invalid file key: path traversal detected');
    }
    return resolved;
  }

  async upload(key: string, body: Buffer, contentType: string): Promise<string> {
    if (this.useLocal) {
      const filePath = this.validateLocalPath(key);
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(filePath, body);
      return `/uploads/${key}`;
    }

    await this.client!.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );

    return key.startsWith(`${PRIVATE_PREFIX}/`) ? `/uploads/${key}` : this.getPublicUrl(key);
  }

  /** Where files for signed-in members go. On disk one folder is enough: the API guards it. */
  get privatePrefix(): string {
    return this.useLocal ? 'uploads' : PRIVATE_PREFIX;
  }

  /** A private object for the /uploads route; null on disk storage or when there is none. */
  async readPrivate(key: string, range?: string): Promise<GetObjectCommandOutput | null> {
    if (this.useLocal || !key.startsWith(`${PRIVATE_PREFIX}/`)) return null;
    try {
      return await this.client!.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range }));
    } catch (err) {
      if ((err as { name?: string }).name === 'NoSuchKey') return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    if (this.useLocal) {
      const filePath = this.validateLocalPath(key);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      return;
    }

    await this.client!.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
  }

  getPublicUrl(key: string): string {
    if (this.publicUrl) {
      return `${this.publicUrl}/${key}`;
    }
    const endpoint = process.env.S3_ENDPOINT || '';
    return `${endpoint}/${this.bucket}/${key}`;
  }
}
