import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { S3Client } from '@aws-sdk/client-s3';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { protectStoredFiles } from './protect-stored-files';

/** Same disposable database as security.postgres.spec.ts; the real S3 client against a small stand-in. */
describe.skipIf(process.env.FAMILY_DISPOSABLE_DB !== '1')('moving older lesson files out of the public folder', () => {
  const prisma = new PrismaClient();
  const objects = new Set<string>();
  let refuseDelete = false;
  let storage: Server;
  let s3: S3Client;
  let userId = '';
  let postId = '';

  beforeAll(async () => {
    storage = createServer((req, res) => {
      const key = decodeURIComponent(req.url!.split('?')[0].replace('/bucket/', ''));
      if (req.method === 'PUT') {
        const source = decodeURIComponent(String(req.headers['x-amz-copy-source'])).replace('bucket/', '');
        if (!objects.has(source)) return res.writeHead(404).end();
        objects.add(key);
        return res.writeHead(200, { 'Content-Type': 'application/xml' }).end('<CopyObjectResult><ETag>"x"</ETag></CopyObjectResult>');
      }
      if (req.method === 'DELETE') {
        if (refuseDelete) return res.writeHead(403).end();
        objects.delete(key);
        return res.writeHead(204).end();
      }
      return res.writeHead(objects.has(key) ? 200 : 404).end();
    });
    await new Promise<void>((resolve) => storage.listen(0, '127.0.0.1', resolve));
    s3 = new S3Client({
      endpoint: `http://127.0.0.1:${(storage.address() as AddressInfo).port}`, region: 'us-east-1', forcePathStyle: true, maxAttempts: 1,
      credentials: { accessKeyId: 'synthetic', secretAccessKey: 'synthetic' },
    });
    const user = await prisma.user.create({ data: { name: 'Synthetic', email: randomUUID() + '@example.test' } });
    userId = user.id;
    postId = (await prisma.post.create({ data: { authorId: userId, content: 'x' } })).id;
  });
  afterAll(async () => {
    await prisma.post.deleteMany({ where: { authorId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
    await new Promise((resolve) => storage.close(resolve));
  });

  async function stored(name: string, inStorage = true) {
    const key = `uploads/${userId}/${randomUUID()}-${name}`;
    const url = 'https://cdn.example.test/' + key;
    if (inStorage) objects.add(key);
    const { id } = await prisma.upload.create({ data: { userId, key, url, filename: name, mimeType: 'x/y', size: 1 } });
    const attachment = await prisma.postAttachment.create({ data: { postId, filename: name, url, mimeType: 'x/y', size: 1 } });
    return { id, key, moved: key.replace('uploads/', 'private/'), attachment: attachment.id };
  }
  const run = async (apply: boolean) => protectStoredFiles(prisma, s3, 'bucket', apply);
  const link = async (id: string) => (await prisma.postAttachment.findUniqueOrThrow({ where: { id } })).url;

  it('only reports first, then moves files with their links and leaves the rest alone', async () => {
    const pdf = await stored('plan.pdf');
    const picture = await stored('photo.png');
    const linked = await stored('sheet.pdf');
    const lost = await stored('lost.pdf', false);
    await prisma.post.update({ where: { id: postId }, data: { content: `See https://cdn.example.test/${linked.key}` } });

    const before = [...objects].sort();
    expect((await run(false)).moved).toEqual([pdf.key]);
    expect([...objects].sort()).toEqual(before);
    expect(await link(pdf.attachment)).toContain('cdn.example.test');

    const result = await run(true);
    expect(result.moved).toEqual([pdf.key]);
    expect(result.elsewhere).toEqual([{ key: linked.key, columns: ['Post.content'] }]);
    expect(result.failed).toEqual([{ key: lost.key, reason: 'not in the bucket' }]);
    expect(objects).toEqual(new Set([pdf.moved, picture.key, linked.key]));
    expect(await link(pdf.attachment)).toBe('/uploads/' + pdf.moved);
    expect(await prisma.upload.findUniqueOrThrow({ where: { id: pdf.id } })).toMatchObject({ key: pdf.moved, url: '/uploads/' + pdf.moved });
    expect(await link(picture.attachment)).toContain('cdn.example.test');
    expect((await run(true)).moved).toEqual([]);
  });

  it('removes the public copy on the next run when a run was cut off', async () => {
    const pdf = await stored('second.pdf');
    refuseDelete = true;
    expect((await run(true)).failed.map((f) => f.key)).toContain(pdf.key);
    expect(await link(pdf.attachment)).toBe('/uploads/' + pdf.moved);
    expect(objects).toContain(pdf.key);
    refuseDelete = false;
    expect((await run(true)).moved).toEqual([pdf.key]);
    expect(objects).not.toContain(pdf.key);
    expect(objects).toContain(pdf.moved);
  });
});
