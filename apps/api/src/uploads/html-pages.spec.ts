import { describe, it, expect, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UploadsService } from './uploads.service';
import { setUploadHeaders, UPLOAD_SANDBOX_POLICY } from './sandboxed-files';
import { protectLessonAttachments } from './attachment-links';
import { imageExtension } from './image-extension';

function service() {
  const prisma: any = { upload: { aggregate: vi.fn(async () => ({ _sum: { size: null } })), create: vi.fn(async ({ data }: any) => ({ id: 'u1', ...data })) } };
  const s3: any = { privatePrefix: 'uploads', upload: vi.fn(async (key: string) => `/uploads/${key}`) };
  return { uploads: new UploadsService(prisma, s3), s3 };
}

const page = (originalname: string, mimetype = 'text/html') => ({
  originalname, mimetype, size: 2048, buffer: Buffer.from('<!DOCTYPE html><script>1</script>'),
}) as Express.Multer.File;

describe('HTML pages as attachments', () => {
  it('lets an admin upload an interactive page', async () => {
    const { uploads, s3 } = service();
    const result = await uploads.uploadFile('admin1', page('Werkstatt.html'), 'ADMIN');
    expect(result.url).toMatch(/^\/uploads\/uploads\/admin1\/.+-Werkstatt\.html$/);
    expect(s3.upload).toHaveBeenCalled();
  });

  it('refuses HTML from members', async () => {
    const { uploads } = service();
    await expect(uploads.uploadFile('m1', page('page.html'), 'MEMBER')).rejects.toThrow(ForbiddenException);
    await expect(uploads.uploadFile('m1', page('page.htm', 'application/pdf'), 'MEMBER')).rejects.toThrow();
  });

  it('refuses a file named unlike its type', async () => {
    const { uploads } = service();
    const svg = { ...page('drawing.svg', 'application/pdf'), buffer: Buffer.from('%PDF<svg onload=alert(1)>') } as Express.Multer.File;
    await expect(uploads.uploadFile('m1', svg, 'MEMBER')).rejects.toThrow(BadRequestException);
  });

  it('stores a picture under the extension of its checked type, never the sent name', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    for (const [name, stored] of [['x.html', 'x.png'], ['photo.png.svg', 'photo.png.png'], ['image', 'image.png'], ['Bild.PNG', 'Bild.png']]) {
      const { uploads } = service();
      const file = { originalname: name, mimetype: 'image/png', size: 6, buffer: png } as Express.Multer.File;
      const result = await uploads.uploadImage('m1', file);
      expect(result.key.endsWith(`-${stored}`)).toBe(true);
    }
    // Avatars (users.controller.ts) are named the same way.
    expect(imageExtension('image/jpeg')).toBe('.jpg');
    expect(() => imageExtension('image/svg+xml')).toThrow();
  });

  it('opens HTML (and anything else a browser runs) as an isolated page', () => {
    const headers: Record<string, string> = {};
    const res: any = { setHeader: (k: string, v: string) => { headers[k] = v; } };
    setUploadHeaders(res, '/app/uploads/uploads/admin1/x-Werkstatt.html');
    expect(headers['Content-Security-Policy']).toBe(UPLOAD_SANDBOX_POLICY);
    expect(UPLOAD_SANDBOX_POLICY).toContain('allow-scripts');
    expect(UPLOAD_SANDBOX_POLICY).not.toContain('allow-same-origin');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('no-referrer');
  });

  it('leaves documents, pictures and audio as they are', () => {
    for (const file of ['a.pdf', 'b.PNG', 'c.mp3', 'd.pptx', 'v.mp4']) {
      const headers: Record<string, string> = {};
      setUploadHeaders({ setHeader: (k: string, v: string) => { headers[k] = v; } } as any, `/x/${file}`);
      expect(headers['Content-Security-Policy']).toBeUndefined();
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
    }
  });

  it('serves an HTML page only through a signed link', async () => {
    const prisma: any = {
      lessonAttachment: { findFirst: vi.fn().mockResolvedValue(null) },
      recordingAttachment: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const next = vi.fn();
    const res: any = { status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn() };
    await protectLessonAttachments(prisma)({ path: '/uploads/admin1/x-Werkstatt.html', query: {} } as any, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
