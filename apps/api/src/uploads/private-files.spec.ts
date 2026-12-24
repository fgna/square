import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { protectLessonAttachments, signUploadPath } from './attachment-links';
import { servePrivateFiles } from './private-files';
import { S3Service } from './s3.service';
import { UploadsService } from './uploads.service';

const PDF = '%PDF-1.7 synthetic';

/** The real S3 client against a small stand-in for the storage. */
describe('lesson files with S3 storage', () => {
  const env = { ...process.env };
  const objects = new Map<string, { body: Buffer; type?: string }>();
  let storage: Server;
  let nest: INestApplication;
  let app: Server;
  let uploads: UploadsService;

  beforeAll(async () => {
    storage = createServer((req, res) => {
      const key = decodeURIComponent(req.url!.split('?')[0].replace('/bucket/', ''));
      if (req.method === 'PUT') {
        const parts: Buffer[] = [];
        req.on('data', (part) => parts.push(part)).on('end', () => {
          objects.set(key, { body: Buffer.concat(parts), type: req.headers['content-type'] });
          res.end();
        });
        return;
      }
      const object = objects.get(key);
      if (!object) return res.writeHead(404, { 'Content-Type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
      const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
      const body = range ? object.body.subarray(Number(range[1]), Number(range[2]) + 1) : object.body;
      res.writeHead(range ? 206 : 200, {
        'Content-Type': object.type, 'Content-Length': body.length,
        ...(range && { 'Content-Range': `bytes ${range[1]}-${range[2]}/${object.body.length}` }),
      }).end(body);
    });
    await new Promise<void>((resolve) => storage.listen(0, '127.0.0.1', resolve));
    Object.assign(process.env, {
      S3_ENDPOINT: `http://127.0.0.1:${(storage.address() as AddressInfo).port}`, S3_BUCKET: 'bucket',
      S3_ACCESS_KEY: 'synthetic', S3_SECRET_KEY: 'synthetic', S3_PUBLIC_URL: 'https://cdn.example.test',
    });
    const s3 = new S3Service();
    const none = { findFirst: async () => null };
    const prisma: any = {
      lessonAttachment: none, recordingAttachment: none,
      upload: { aggregate: async () => ({ _sum: { size: null } }), create: async ({ data }: any) => ({ id: 'u', ...data }) },
    };
    uploads = new UploadsService(prisma, s3);
    nest = (await Test.createTestingModule({}).compile()).createNestApplication();
    nest.use('/uploads', protectLessonAttachments(prisma), servePrivateFiles(s3));
    await nest.init();
    app = nest.getHttpServer();
  });
  afterAll(async () => { process.env = env; await nest?.close(); await new Promise((resolve) => storage.close(resolve)); });

  const file = (name: string, mimetype: string, content: string) => ({ originalname: name, mimetype, size: content.length, buffer: Buffer.from(content) }) as Express.Multer.File;

  it('hands a document out only against a signed link', async () => {
    const { url, key } = await uploads.uploadFile('m1', file('plan.pdf', 'application/pdf', PDF));
    expect(url).toBe('/uploads/' + key);
    expect(key).toMatch(/^private\/m1\//);
    await request(app).get(url).expect(403);
    const whole = await request(app).get(signUploadPath(url)).expect(200).expect('Content-Type', 'application/pdf').expect('X-Content-Type-Options', 'nosniff');
    expect(whole.body.toString()).toBe(PDF);
    const part = await request(app).get(signUploadPath(url)).set('Range', 'bytes=0-3').expect(206).expect('Content-Range', `bytes 0-3/${PDF.length}`);
    expect(part.body.toString()).toBe('%PDF');
    await request(app).head(signUploadPath(url)).expect(200).expect('Content-Length', String(PDF.length));
    await request(app).get(signUploadPath('/uploads/private/m1/missing.pdf')).expect(404);
  });

  it('keeps pages isolated and pictures at the public address', async () => {
    const page = await uploads.uploadFile('a1', file('page.html', 'text/html', '<p>x</p>'), 'ADMIN');
    await request(app).get(signUploadPath(page.url)).expect(200).expect('Content-Security-Policy', /^sandbox/);
    // Named like a document, it is served as one and never runs.
    const disguised = await uploads.uploadFile('a1', file('page.docx', 'text/html', '<script>1</script>'), 'ADMIN');
    const served = await request(app).get(signUploadPath(disguised.url)).expect(200).expect('X-Content-Type-Options', 'nosniff');
    expect(served.headers['content-type']).toMatch(/wordprocessingml/);
    const picture = await uploads.uploadImage('m1', file('a.gif', 'image/gif', 'GIF89a'));
    expect(picture.url).toMatch(/^https:\/\/cdn\.example\.test\/uploads\/m1\//);
    // Only private objects are read through this route.
    await request(app).get('/uploads/' + picture.key).expect(404);
  });
});

describe('storage per member', () => {
  const setup = (stored: number) => {
    const prisma: any = { upload: { aggregate: vi.fn(async () => ({ _sum: { size: stored } })), create: vi.fn(async ({ data }: any) => data) } };
    const s3: any = { privatePrefix: 'uploads', upload: vi.fn(async (key: string) => '/uploads/' + key) };
    return { s3, service: new UploadsService(prisma, s3) };
  };
  const picture = { originalname: 'a.gif', mimetype: 'image/gif', size: 6 * 1024 * 1024, buffer: Buffer.from('GIF89a') } as Express.Multer.File;
  const MB = 1024 * 1024;

  it('refuses what exceeds it, counting parallel uploads, but never for admins', async () => {
    const { service, s3 } = setup(1014 * MB);
    const results = await Promise.allSettled([service.uploadImage('m1', picture), service.uploadImage('m1', picture)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(s3.upload).toHaveBeenCalledTimes(1);
    // A refused or finished upload no longer counts as pending.
    await expect(service.uploadImage('m1', picture)).resolves.toBeDefined();
    await expect(setup(1020 * MB).service.uploadImage('m1', picture)).rejects.toThrow(/storage is full/);
    await expect(setup(5000 * MB).service.uploadImage('a1', picture, 'ADMIN')).resolves.toBeDefined();
  });
});
