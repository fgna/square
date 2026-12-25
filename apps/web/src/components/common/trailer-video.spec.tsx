// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ default: { get } }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { TrailerVideo } from './trailer-video';

describe('TrailerVideo', () => {
  afterEach(() => { cleanup(); get.mockReset(); });

  it('loads nothing before the visitor taps it, then plays the uploaded film', async () => {
    get.mockResolvedValue({ data: { videoFileUrl: 'https://api.example.com/uploads/videos/a.mp4?exp=1&sig=2', videoEmbedUrl: null } });
    const { container } = render(<TrailerVideo />);
    expect(get).not.toHaveBeenCalled();
    expect(container.querySelector('video, iframe')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'trailer' }));
    await waitFor(() => expect(container.querySelector('video')?.getAttribute('src')).toContain('a.mp4?exp=1'));
    expect(get).toHaveBeenCalledWith('/platform/trailer');
  });

  it('keeps the privacy notice before an external player', async () => {
    get.mockResolvedValue({ data: { videoFileUrl: null, videoEmbedUrl: 'https://player.vimeo.com/video/1' } });
    const { container } = render(<TrailerVideo />);
    fireEvent.click(screen.getByRole('button'));
    await screen.findByText(/notice/);
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('is one small button on the sign-in page and plays there too', async () => {
    get.mockResolvedValue({ data: { videoFileUrl: 'https://api.example.com/uploads/videos/a.mp4', videoEmbedUrl: null } });
    const { container } = render(<TrailerVideo compact />);
    fireEvent.click(screen.getByRole('button', { name: 'trailer' }));
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull());
  });

  it('can be tried again after an error', async () => {
    get.mockRejectedValueOnce(new Error('offline'));
    render(<TrailerVideo />);
    fireEvent.click(screen.getByRole('button'));
    expect((await screen.findByRole('button', { name: 'trailerFailed' })).hasAttribute('disabled')).toBe(false);
  });
});
