import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Post } from '@community/shared';
import { EditPost, hasText, isHtmlContent } from './edit-post';

const api = vi.hoisted(() => ({ put: vi.fn(), get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
const auth = vi.hoisted(() => ({ user: { role: 'MEMBER' } as { role: string } | null }));
vi.mock('@/lib/api-client', () => ({ default: api }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-course-editor', () => ({ uploadLessonImage: vi.fn() }));
// The real editor needs a browser layout engine; a textarea stands in for it.
vi.mock('./rich-text-editor', () => ({
  RichTextEditor: ({ content, onChange, onUploadImage }: { content: string; onChange: (html: string) => void; onUploadImage?: unknown }) => (
    <textarea aria-label="Rich editor" data-images={onUploadImage ? 'on' : 'off'} defaultValue={content} onChange={(e) => onChange(e.target.value)} />
  ),
}));
// Uploading happens in the picker; here it hands over one finished upload.
vi.mock('./post-attachments-picker', () => ({
  PostAttachmentsPicker: ({ value, onChange }: { value: unknown[]; onChange: (v: unknown[]) => void }) => (
    <button type="button" onClick={() => onChange([...value, { label: 'new.mp3', uploadId: 'up-9' }])}>Attach audio</button>
  ),
}));

function post(content: string, extra: object = {}): Post {
  return { id: 'post-1', content, ...extra } as Post;
}

function renderEditor(p: Post, onDone = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EditPost post={p} onDone={onDone} />
    </QueryClientProvider>,
  );
  return onDone;
}

describe('isHtmlContent / hasText', () => {
  it('tells rich-text posts from plain ones', () => {
    expect(isHtmlContent('<p>Hello</p>')).toBe(true);
    expect(isHtmlContent('Hello #leadership')).toBe(false);
  });

  it('treats markup without words as empty', () => {
    expect(hasText('<p></p>')).toBe(false);
    expect(hasText('  ')).toBe(false);
    expect(hasText('<p>Hi</p>')).toBe(true);
  });
});

describe('EditPost', () => {
  beforeEach(() => {
    auth.user = { role: 'MEMBER' };
    api.put.mockReset().mockResolvedValue({ data: {} });
    api.get.mockReset().mockResolvedValue({ data: [{ id: 'c1', name: 'Leadership' }, { id: 'c2', name: 'Growth' }] });
    api.post.mockReset().mockResolvedValue({ data: {} });
    api.delete.mockReset().mockResolvedValue({ data: {} });
  });

  it('saves an edited plain post and closes the editor', async () => {
    const onDone = renderEditor(post('Helo world'));

    const box = screen.getByLabelText('Edit post');
    await userEvent.clear(box);
    await userEvent.type(box, 'Hello world  ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/posts/post-1', { content: 'Hello world' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('offers the rich editor for a rich-text post', () => {
    renderEditor(post('<p>Formatted</p>'));
    expect(screen.getByLabelText('Rich editor')).toBeInTheDocument();
  });

  it('does not save an unchanged or emptied post', async () => {
    renderEditor(post('Unchanged'));
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();

    await userEvent.clear(screen.getByLabelText('Edit post'));
    expect(save).toBeDisabled();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('cancels without saving', async () => {
    const onDone = renderEditor(post('Unchanged'));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onDone).toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('changes the topics of a post, also without touching the text', async () => {
    const onDone = renderEditor(post('Text', { categories: [{ category: { id: 'c1' } }] }));
    await userEvent.click(await screen.findByRole('button', { name: 'Growth' }));
    await userEvent.click(screen.getByRole('button', { name: 'Leadership' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/posts/post-1', { content: 'Text', categoryIds: ['c2'] }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('shows members neither image uploads nor attachments', async () => {
    renderEditor(post('<p>Formatted</p>', { attachments: [{ id: 'a1', filename: 'mm.mp3', mimeType: 'audio/mpeg' }] }));
    expect(screen.getByLabelText('Rich editor')).toHaveAttribute('data-images', 'off');
    expect(screen.queryByText('mm.mp3')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Attach audio' })).not.toBeInTheDocument();
  });

  it('lets admins upload images and swap attachments, applied on save', async () => {
    auth.user = { role: 'ADMIN' };
    const onDone = renderEditor(post('<p>Monday</p>', {
      attachments: [{ id: 'a1', filename: 'old.mp3', mimeType: 'audio/mpeg' }],
    }));
    expect(screen.getByLabelText('Rich editor')).toHaveAttribute('data-images', 'on');

    await userEvent.click(screen.getByRole('button', { name: 'Remove attachment' }));
    expect(screen.queryByText('old.mp3')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Attach audio' }));
    expect(api.delete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.put).toHaveBeenCalledWith('/posts/post-1', { content: '<p>Monday</p>' });
    expect(api.delete).toHaveBeenCalledWith('/posts/attachments/a1');
    expect(api.post).toHaveBeenCalledWith('/posts/post-1/attachments', { uploadId: 'up-9', videoUrl: undefined });
  });

  it('keeps the editor open and says so when saving fails', async () => {
    auth.user = { role: 'ADMIN' };
    api.post.mockRejectedValue(new Error('down'));
    const onDone = renderEditor(post('Text'));
    await userEvent.click(screen.getByRole('button', { name: 'Attach audio' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});
