import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Post } from '@community/shared';
import { CommentList, toThreads } from './comment-list';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ default: api }));

const author = { id: 'u2', name: 'Bea Beispiel', avatarUrl: null };

// As the feed list delivers a post: the number of comments, not the comments.
function listedPost(): Post {
  return { id: 'post-1', content: 'Hallo', comments: undefined, _count: { comments: 1, reactions: 0 } } as unknown as Post;
}

function renderList(p: Post) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CommentList post={p} />
    </QueryClientProvider>,
  );
}

describe('CommentList', () => {
  beforeEach(() => {
    api.get.mockReset().mockResolvedValue({
      data: { id: 'post-1', comments: [{ id: 'c1', content: 'Guter Punkt!', createdAt: new Date().toISOString(), author }] },
    });
    api.post.mockReset().mockResolvedValue({ data: {} });
  });

  it('loads and shows the comments of a post from the feed list', async () => {
    renderList(listedPost());
    expect(await screen.findByText('Guter Punkt!')).toBeInTheDocument();
    expect(screen.getByText('Bea Beispiel')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/posts/post-1');
  });

  it('shows a new comment after it is sent', async () => {
    renderList(listedPost());
    await screen.findByText('Guter Punkt!');
    api.get.mockResolvedValue({
      data: {
        id: 'post-1',
        comments: [
          { id: 'c1', content: 'Guter Punkt!', createdAt: new Date().toISOString(), author },
          { id: 'c2', content: 'Sehe ich auch so', createdAt: new Date().toISOString(), author: { ...author, id: 'u3', name: 'Carl' } },
        ],
      },
    });

    await userEvent.type(screen.getByPlaceholderText('Write a comment...'), 'Sehe ich auch so');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(api.post).toHaveBeenCalledWith('/posts/post-1/comments', { content: 'Sehe ich auch so' });
    expect(await screen.findByText('Sehe ich auch so')).toBeInTheDocument();
  });

  it('says so when the comments cannot be loaded', async () => {
    api.get.mockRejectedValue(new Error('down'));
    renderList(listedPost());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
  it('shows replies under their comment', async () => {
    api.get.mockResolvedValue({
      data: {
        id: 'post-1',
        comments: [
          { id: 'c1', content: 'Guter Punkt!', createdAt: new Date().toISOString(), author },
          { id: 'c2', content: 'Zweiter Gedanke', createdAt: new Date().toISOString(), author },
          { id: 'r1', parentId: 'c1', content: 'Danke dir', createdAt: new Date().toISOString(), author: { ...author, id: 'u3', name: 'Carl' } },
        ],
      },
    });
    const { container } = renderList(listedPost());
    await screen.findByText('Danke dir');
    const text = container.textContent ?? '';
    expect(text.indexOf('Guter Punkt!')).toBeLessThan(text.indexOf('Danke dir'));
    expect(text.indexOf('Danke dir')).toBeLessThan(text.indexOf('Zweiter Gedanke'));
  });

  it('answers a comment as a reply in its thread', async () => {
    renderList(listedPost());
    await screen.findByText('Guter Punkt!');
    await userEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const field = screen.getByLabelText('Write a reply...');
    expect(field).toHaveValue('@Bea Beispiel ');
    await userEvent.type(field, 'stimmt');
    await userEvent.click(screen.getAllByRole('button', { name: 'Send' })[0]);
    expect(api.post).toHaveBeenCalledWith('/posts/post-1/comments', { content: '@Bea Beispiel stimmt', parentId: 'c1' });
  });

  it('puts a reply to a reply into the same thread with the name it answers', async () => {
    api.get.mockResolvedValue({
      data: {
        id: 'post-1',
        comments: [
          { id: 'c1', content: 'Guter Punkt!', createdAt: new Date().toISOString(), author },
          { id: 'r1', parentId: 'c1', content: 'Danke dir', createdAt: new Date().toISOString(), author: { ...author, id: 'u3', name: 'Carl' } },
        ],
      },
    });
    renderList(listedPost());
    await screen.findByText('Danke dir');
    await userEvent.click(screen.getAllByRole('button', { name: 'Reply' })[1]);
    const field = screen.getByLabelText('Write a reply...');
    expect(field).toHaveValue('@Carl ');
    await userEvent.type(field, 'genau');
    await userEvent.click(screen.getAllByRole('button', { name: 'Send' })[0]);
    expect(api.post).toHaveBeenCalledWith('/posts/post-1/comments', { content: '@Carl genau', parentId: 'c1' });
  });

  it('closes the reply field on cancel without sending', async () => {
    renderList(listedPost());
    await screen.findByText('Guter Punkt!');
    await userEvent.click(screen.getByRole('button', { name: 'Reply' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Write a reply...')).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('toThreads', () => {
  const c = (id: string, parentId?: string) => ({ id, parentId, content: id, author, createdAt: '', updatedAt: '' }) as never;

  it('keeps a reply whose comment is missing at the top level', () => {
    const threads = toThreads([c('a'), c('r', 'gone')]);
    expect(threads.map((t) => t.comment.id)).toEqual(['a', 'r']);
  });
});
