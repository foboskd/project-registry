import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Global, Logger, Module } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

/** Хранилище файлов вложений. В БД лежат только метаданные и ключ. */
export interface FileStorage {
  init(): Promise<void>;
  put(key: string, body: Buffer, mimeType: string): Promise<void>;
  get(key: string): Promise<Readable>;
  remove(key: string): Promise<void>;
}

export const STORAGE = Symbol('STORAGE');

/** S3-совместимое хранилище (MinIO из docker-compose или облачное). */
export class S3Storage implements FileStorage {
  private readonly client: S3Client;
  private readonly bucket = process.env.S3_BUCKET ?? 'attachments';
  private readonly logger = new Logger('S3Storage');

  constructor() {
    this.client = new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION ?? 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY ?? '',
        secretAccessKey: process.env.S3_SECRET_KEY ?? '',
      },
    });
  }

  async init() {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.logger.log(`Bucket ${this.bucket} created`);
    }
  }

  async put(key: string, body: Buffer, mimeType: string) {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: mimeType }),
    );
  }

  async get(key: string): Promise<Readable> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return res.Body as Readable;
  }

  async remove(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/** Папка на диске: для простых установок без MinIO. */
export class LocalStorage implements FileStorage {
  private readonly root = path.resolve(process.env.LOCAL_STORAGE_DIR ?? './storage');

  private file(key: string) {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return full;
  }

  async init() {
    await mkdir(this.root, { recursive: true });
  }

  async put(key: string, body: Buffer) {
    const full = this.file(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body);
  }

  async get(key: string): Promise<Readable> {
    const full = this.file(key);
    await stat(full);
    return createReadStream(full);
  }

  async remove(key: string) {
    await rm(this.file(key), { force: true });
  }
}

@Global()
@Module({
  providers: [
    {
      provide: STORAGE,
      useFactory: (): FileStorage =>
        (process.env.STORAGE_DRIVER ?? 'local') === 's3' ? new S3Storage() : new LocalStorage(),
    },
  ],
  exports: [STORAGE],
})
export class StorageModule {}
