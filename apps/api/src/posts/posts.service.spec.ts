import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { PostsService } from './posts.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotFoundException, ForbiddenException } from '@nestjs/common';
import { PostTypeEnum } from './dto/create-post.dto';

const mockPrisma = {
  postReport: { upsert: vi.fn() },
  postAttachment: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn(), create: vi.fn(), findUnique: vi.fn(), delete: vi.fn(), count: vi.fn().mockResolvedValue(0) },
  upload: { findUnique: vi.fn() },
  lesson: { count: vi.fn().mockResolvedValue(0) },
  recording: { count: vi.fn().mockResolvedValue(0) },
  platformSettings: { count: vi.fn().mockResolvedValue(0) },
  post: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    count: vi.fn(),
  },
  comment: {
    create: vi.fn(),
    findUnique: vi.fn(),
  },
  reaction: {
    findUnique: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
  },
  userInterest: {
    findMany: vi.fn(),
  },
};

describe('PostsService', () => {
  let service: PostsService;

  const mockNotifications = {
    create: vi.fn().mockResolvedValue(null),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PostsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    service = module.get<PostsService>(PostsService);
    vi.clearAllMocks();
  });

  describe('findAll', () => {
    it('should return paginated posts', async () => {
      const mockPosts = [{ id: '1', content: 'Hello' }];
      mockPrisma.post.findMany.mockResolvedValue(mockPosts);
      mockPrisma.post.count.mockResolvedValue(1);

      const result = await service.findAll(1, 20);

      expect(result.data).toEqual(mockPosts);
      expect(result.total).toBe(1);
      expect(result.page).toBe(1);
    });

    // The feed passes prioritize='interests' (#104). Before that it passed
    // nothing, so this branch had no caller and no test.
    describe("prioritize='interests'", () => {
      const post = (id: string, categoryId: string | null, createdAt: string, isPinned = false) => ({
        id,
        isPinned,
        createdAt,
        categories: categoryId ? [{ category: { id: categoryId } }] : [],
      });

      // The ordering itself — pinned first, then posts on the member's
      // interests, then the rest, consistently across pages (#117) — is
      // covered in posts.interest-order.spec.ts against the grouped queries.

      it('falls back to date order when the member picked no interests', async () => {
        mockPrisma.userInterest.findMany.mockResolvedValue([]);
        const posts = [post('a', null, '2026-09-19T10:00:00Z')];
        mockPrisma.post.findMany.mockResolvedValue(posts);
        mockPrisma.post.count.mockResolvedValue(1);

        const result = await service.findAll(1, 20, 'user-1', undefined, 'interests');

        expect(result.data).toEqual(posts);
      });

      it('ignores the flag for an anonymous caller rather than querying interests', async () => {
        const posts = [post('a', 'cat-fitness', '2026-09-19T10:00:00Z')];
        mockPrisma.post.findMany.mockResolvedValue(posts);
        mockPrisma.post.count.mockResolvedValue(1);

        const result = await service.findAll(1, 20, undefined, undefined, 'interests');

        expect(mockPrisma.userInterest.findMany).not.toHaveBeenCalled();
        expect(result.data).toEqual(posts);
      });
    });
  });

  describe('create', () => {
    it('should create a new post', async () => {
      const mockPost = { id: '1', content: 'Test post', authorId: 'user-1' };
      mockPrisma.post.create.mockResolvedValue(mockPost);

      const result = await service.create({ content: 'Test post' }, 'user-1');
      expect(result.content).toBe('Test post');
    });

    it('refuses an announcement from a member', async () => {
      await expect(
        service.create({ content: 'Big news', type: PostTypeEnum.ANNOUNCEMENT }, 'user-1', 'MEMBER'),
      ).rejects.toThrow('Only admins can post announcements');
      expect(mockPrisma.post.create).not.toHaveBeenCalled();
    });

    it('lets an admin post an announcement', async () => {
      mockPrisma.post.create.mockResolvedValue({ id: '2', content: 'Big news', type: 'ANNOUNCEMENT' });

      const result = await service.create({ content: 'Big news', type: PostTypeEnum.ANNOUNCEMENT }, 'admin-1', 'ADMIN');
      expect(result.type).toBe('ANNOUNCEMENT');
    });
  });

  describe('attachments', () => {
    it('attaches an audio upload and hands out a signed link', async () => {
      mockPrisma.post.findUnique.mockResolvedValue({ id: '1' });
      mockPrisma.upload.findUnique.mockResolvedValue({ filename: 'Montag.m4a', url: '/uploads/uploads/a/montag.m4a', mimeType: 'audio/mp4', size: 1200 });
      mockPrisma.postAttachment.findFirst.mockResolvedValue(null);
      mockPrisma.postAttachment.create.mockImplementation(async ({ data }: any) => ({ id: 'a1', ...data }));

      const a = await service.addAttachment('1', { uploadId: 'up1' });
      expect(mockPrisma.postAttachment.create).toHaveBeenCalledWith({
        data: { postId: '1', filename: 'Montag.m4a', url: '/uploads/uploads/a/montag.m4a', mimeType: 'audio/mp4', size: 1200, order: 1 },
      });
      expect(a.url).toMatch(/\/uploads\/uploads\/a\/montag\.m4a\?exp=\d+&sig=[0-9a-f]+$/);
    });

    it('refuses documents and unknown videos', async () => {
      mockPrisma.post.findUnique.mockResolvedValue({ id: '1' });
      mockPrisma.upload.findUnique.mockResolvedValue({ filename: 'x.pdf', url: '/uploads/uploads/x.pdf', mimeType: 'application/pdf', size: 1 });
      await expect(service.addAttachment('1', { uploadId: 'up1' })).rejects.toThrow('Only audio and videos');
      await expect(service.addAttachment('1', { videoUrl: '/uploads/videos/0b4c5a52-8e8f-4d55-9a0e-6f3e1b2c3d4e.mp4' })).rejects.toThrow('Uploaded video not found');
    });

    it('sends members signed links for the attachments in the feed', async () => {
      mockPrisma.post.findMany.mockResolvedValue([
        { id: '1', attachments: [{ id: 'a1', url: '/uploads/uploads/a/montag.m4a', mimeType: 'audio/mp4' }] },
      ]);
      mockPrisma.post.count.mockResolvedValue(1);
      const { data } = await service.findAll(1, 20);
      expect(data[0].attachments[0].url).toMatch(/montag\.m4a\?exp=\d+&sig=/);
    });
  });

  describe('delete', () => {
    it('should allow author to delete their post', async () => {
      mockPrisma.post.findUnique.mockResolvedValue({ id: '1', authorId: 'user-1' });
      mockPrisma.post.delete.mockResolvedValue({ id: '1' });

      const result = await service.delete('1', 'user-1', 'MEMBER');
      expect(result.message).toBe('Post deleted');
    });

    it('should throw ForbiddenException if user is not author and not admin', async () => {
      mockPrisma.post.findUnique.mockResolvedValue({ id: '1', authorId: 'user-2' });

      await expect(service.delete('1', 'user-1', 'MEMBER')).rejects.toThrow(ForbiddenException);
    });

    it('should allow admin to delete any post', async () => {
      mockPrisma.post.findUnique.mockResolvedValue({ id: '1', authorId: 'user-2' });
      mockPrisma.post.delete.mockResolvedValue({ id: '1' });

      const result = await service.delete('1', 'admin-1', 'ADMIN');
      expect(result.message).toBe('Post deleted');
    });
  });

  describe('report', () => {
    beforeEach(() => {
      mockPrisma.postReport.upsert.mockResolvedValue({});
    });

    it('records one report per member and post, reopening it if reported again', async () => {
      mockPrisma.post.findUnique.mockResolvedValue({ id: 'p1', authorId: 'author-1' });

      await service.report('p1', 'member-1', '  Spam  ');

      expect(mockPrisma.postReport.upsert).toHaveBeenCalledWith({
        where: { postId_reporterId: { postId: 'p1', reporterId: 'member-1' } },
        update: { reason: 'Spam', resolvedAt: null },
        create: { postId: 'p1', reporterId: 'member-1', reason: 'Spam' },
      });
    });

    it('does not let members report their own post', async () => {
      mockPrisma.post.findUnique.mockResolvedValue({ id: 'p1', authorId: 'member-1' });

      await expect(service.report('p1', 'member-1', 'Spam')).rejects.toThrow('You cannot report your own post');
    });
  });
  describe('addComment replies', () => {
    beforeEach(() => {
      mockPrisma.post.findUnique.mockResolvedValue({ id: 'p1', authorId: 'author' });
      mockPrisma.comment.create.mockImplementation(async ({ data }) => ({ id: 'new', ...data }));
    });

    it('keeps a comment without parentId at the top level', async () => {
      await service.addComment('p1', { content: 'Hi' }, 'u1');
      expect(mockPrisma.comment.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.comment.create.mock.calls[0][0].data.parentId).toBeNull();
    });

    it('attaches a reply to the comment it answers and tells its writer', async () => {
      mockPrisma.comment.findUnique.mockResolvedValue({ id: 'c1', postId: 'p1', parentId: null, authorId: 'bea' });
      await service.addComment('p1', { content: 'Danke', parentId: 'c1' }, 'u1');
      expect(mockPrisma.comment.create.mock.calls[0][0].data.parentId).toBe('c1');
      expect(mockNotifications.create).toHaveBeenCalledWith('author', 'u1', 'COMMENT', 'p1', 'post');
      expect(mockNotifications.create).toHaveBeenCalledWith('bea', 'u1', 'COMMENT', 'p1', 'post');
    });

    it('puts a reply to a reply into the same thread', async () => {
      mockPrisma.comment.findUnique.mockResolvedValue({ id: 'r1', postId: 'p1', parentId: 'c1', authorId: 'carl' });
      await service.addComment('p1', { content: '@Carl genau', parentId: 'r1' }, 'u1');
      expect(mockPrisma.comment.create.mock.calls[0][0].data.parentId).toBe('c1');
      expect(mockNotifications.create).toHaveBeenCalledWith('carl', 'u1', 'COMMENT', 'p1', 'post');
    });

    it('notifies the post author only once when they wrote the answered comment', async () => {
      mockPrisma.comment.findUnique.mockResolvedValue({ id: 'c1', postId: 'p1', parentId: null, authorId: 'author' });
      await service.addComment('p1', { content: 'Danke', parentId: 'c1' }, 'u1');
      expect(mockNotifications.create).toHaveBeenCalledTimes(1);
    });

    it('rejects a parent comment from another post', async () => {
      mockPrisma.comment.findUnique.mockResolvedValue({ id: 'c9', postId: 'other', parentId: null, authorId: 'bea' });
      await expect(service.addComment('p1', { content: 'x', parentId: 'c9' }, 'u1')).rejects.toThrow(NotFoundException);
      expect(mockPrisma.comment.create).not.toHaveBeenCalled();
    });

    it('rejects a parent comment that does not exist', async () => {
      mockPrisma.comment.findUnique.mockResolvedValue(null);
      await expect(service.addComment('p1', { content: 'x', parentId: 'gone' }, 'u1')).rejects.toThrow(NotFoundException);
    });
  });
});
