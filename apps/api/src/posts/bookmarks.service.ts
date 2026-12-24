import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BookmarksService {
  constructor(private prisma: PrismaService) {}

  async toggle(userId: string, postId: string) {
    const post = await this.prisma.post.findUnique({ where: { id: postId } });
    const existing = await this.prisma.bookmark.findUnique({
      where: { userId_postId: { userId, postId } },
    });

    if (existing) {
      await this.prisma.bookmark.delete({ where: { id: existing.id } });
      return { bookmarked: false };
    }

    // Hidden and scheduled posts cannot be saved; an old bookmark can still be removed.
    if (!post || post.isHidden || post.publishAt) throw new NotFoundException('Post not found');

    await this.prisma.bookmark.create({
      data: { userId, postId },
    });

    return { bookmarked: true };
  }

  async findAll(userId: string, page = 1, limit = 20) {
    limit = Math.max(1, Math.min(limit, 100));
    page = Math.max(1, page);
    const skip = (page - 1) * limit;

    // A post hidden after it was saved is no longer readable here either.
    const where = { userId, post: { isHidden: false, publishAt: null } };

    const [data, total] = await Promise.all([
      this.prisma.bookmark.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          post: {
            select: {
              id: true,
              content: true,
              type: true,
              authorId: true,
              isPinned: true,
              isHidden: true,
              createdAt: true,
              updatedAt: true,
              author: {
                select: { id: true, name: true, avatarUrl: true, role: true },
              },
              categories: {
                select: {
                  category: {
                    select: { id: true, name: true, slug: true, icon: true, color: true },
                  },
                },
              },
              _count: {
                select: { comments: true, reactions: true },
              },
            },
          },
        },
      }),
      this.prisma.bookmark.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async isBookmarked(userId: string, postId: string): Promise<boolean> {
    const bookmark = await this.prisma.bookmark.findUnique({
      where: { userId_postId: { userId, postId } },
    });
    return !!bookmark;
  }
}
