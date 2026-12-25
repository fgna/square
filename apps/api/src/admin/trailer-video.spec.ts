import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AdminService } from './admin.service';
import { PlatformController } from './platform.controller';

const VIDEO = '/uploads/videos/0b4c5a52-8e8f-4d55-9a0e-6f3e1b2c3d4e.mp4';

function setup(current: Record<string, unknown> | null = null) {
  const count = vi.fn().mockResolvedValue(0);
  const prisma = { platformSettings: {
    findUnique: vi.fn().mockResolvedValue(current), count,
    upsert: vi.fn().mockImplementation(async ({ update }) => ({ ...current, ...update })),
  }, lesson: { count }, recording: { count }, postAttachment: { count } };
  return { prisma, count, service: new AdminService(prisma as never, {} as never), controller: new PlatformController(prisma as never) };
}

describe('Trailer on the public landing page', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'trailer-'));
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    mkdirSync(join(root, 'uploads', 'videos'), { recursive: true });
  });
  afterEach(() => { vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); });

  it('shows visitors nothing until an admin sets one', async () => {
    const { controller } = setup();
    expect(await controller.branding()).toMatchObject({ hasTrailer: false });
    expect(await controller.trailer()).toEqual({ videoEmbedUrl: null, videoFileUrl: null });
  });

  it('plays an uploaded trailer from a signed link, never the stored path', async () => {
    const { controller } = setup({ trailerVideoUrl: VIDEO, welcomeVideoUrl: '/uploads/videos/private.mp4' });
    const branding = await controller.branding(), trailer = await controller.trailer();
    expect(branding.hasTrailer).toBe(true);
    expect(JSON.stringify(branding)).not.toContain('/uploads/videos/');
    expect(trailer.videoEmbedUrl).toBeNull();
    expect(trailer.videoFileUrl).toMatch(/0b4c5a52-8e8f-4d55-9a0e-6f3e1b2c3d4e\.mp4\?exp=\d+&sig=[0-9a-f]+$/);
    expect(JSON.stringify(trailer)).not.toContain('private');
  });

  it('refuses other links and missing files, and stores an empty field as none', async () => {
    for (const [trailerVideoUrl, message] of [['https://example.com/a.mp4', 'Trailer must be'], [VIDEO, 'Uploaded video not found']]) {
      const { service, prisma } = setup();
      await expect(service.updatePlatformSettings({ trailerVideoUrl })).rejects.toThrow(message);
      expect(prisma.platformSettings.upsert).not.toHaveBeenCalled();
    }
    const { service, prisma } = setup();
    await service.updatePlatformSettings({ trailerVideoUrl: ' ' });
    expect(prisma.platformSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ trailerVideoUrl: null }) }));
  });

  it('deletes a replaced file, unless it still is the welcome video', async () => {
    const file = join(root, VIDEO);
    writeFileSync(file, 'x');
    const used = setup({ trailerVideoUrl: VIDEO, welcomeVideoUrl: VIDEO });
    used.prisma.platformSettings.count.mockImplementation(async (...args: any[]) => (args[0].where.OR ? 1 : 0));
    await used.service.updatePlatformSettings({ trailerVideoUrl: '' });
    expect(existsSync(file)).toBe(true);
    await setup({ trailerVideoUrl: VIDEO }).service.updatePlatformSettings({ trailerVideoUrl: '' });
    expect(existsSync(file)).toBe(false);
  });
});
