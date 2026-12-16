import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PostCard } from './post-card';

const api = vi.hoisted(() => ({
  get: vi.fn().mockResolvedValue({ data: { bookmarked: false } }),
  patch: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('@/lib/api-client', () => ({ default: api }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'MEMBER' } }) }));

// Like next/link: a click on the wrapping link is taken over and turned into
// client-side navigation to the post.
const navigate = vi.hoisted(() => vi.fn());
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a
      href={href}
      {...rest}
      onClick={(e) => {
        e.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  ),
}));

const post: any = {
  id: 'p1',
  content: '<p>Schau mal hier: <a href="https://google.com" target="_blank" rel="noopener noreferrer" class="md-link">google.com</a> #thema</p>',
  type: 'DISCUSSION',
  authorId: 'someone-else',
  author: { id: 'someone-else', name: 'Ann', avatarUrl: null, role: 'MEMBER' },
  isPinned: false,
  createdAt: new Date().toISOString(),
  _count: { comments: 0, reactions: 0 },
  reactions: [],
};

function renderCard() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PostCard post={post} />
    </QueryClientProvider>,
  );
}

describe('PostCard links in the post text', () => {
  beforeEach(() => navigate.mockClear());

  it('opens a link in the text instead of the post', () => {
    renderCard();
    const link = screen.getByRole('link', { name: 'google.com' });
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(navigate).not.toHaveBeenCalled();
    // The browser follows the link itself (new tab, or the system browser in the app).
    expect(click.defaultPrevented).toBe(false);
  });

  it('still opens the post when the text around the link is clicked', () => {
    renderCard();
    fireEvent.click(screen.getByText(/Schau mal hier/));
    expect(navigate).toHaveBeenCalledWith('/feed/p1');
  });
});
