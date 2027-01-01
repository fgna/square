import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** Search and topic pages show several areas at once; no route switch covers them. */
describe('mixed content leaves out areas that are switched off', () => {
  const previous = process.env.SQUARE_CAPABILITIES;
  beforeAll(() => { process.env.SQUARE_CAPABILITIES = 'courses'; vi.resetModules(); });
  afterAll(() => {
    if (previous === undefined) delete process.env.SQUARE_CAPABILITIES;
    else process.env.SQUARE_CAPABILITIES = previous;
    vi.resetModules();
  });
  const table = () => ({ findMany: vi.fn(async () => []), count: vi.fn(async () => 0) });

  it('search', async () => {
    const { SearchService } = await import('../search/search.service');
    const prisma = { post: table(), user: table(), course: table(), event: table(), recording: table() };
    expect(await new SearchService(prisma as never).search('ada')).toEqual({ posts: [], users: [], courses: [], events: [], recordings: [] });
    for (const off of [prisma.post, prisma.event, prisma.recording]) expect(off.findMany).not.toHaveBeenCalled();
    for (const on of [prisma.user, prisma.course]) expect(on.findMany).toHaveBeenCalledOnce();
  });

  it('topic page', async () => {
    const { CategoriesService } = await import('../categories/categories.service');
    const prisma = { category: { findUnique: vi.fn(async () => ({ id: 'c', name: 'C', slug: 'c' })) }, postCategory: table(), courseCategory: table(), eventCategory: table() };
    const content = await new CategoriesService(prisma as never).findContentByCategory('c');
    expect(content).toMatchObject({ courses: [] });
    expect(content).not.toHaveProperty('posts');
    expect(content).not.toHaveProperty('events');
    expect(prisma.postCategory.findMany).not.toHaveBeenCalled();
    expect(prisma.eventCategory.findMany).not.toHaveBeenCalled();
  });
});
