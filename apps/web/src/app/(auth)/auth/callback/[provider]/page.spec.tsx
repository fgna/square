import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/toast';
import { useToastStore } from '@/store/toast.store';
import messages from '../../../../../../messages/en.json';
import OAuthCallbackPage from './page';

const { oauthLogin, replace } = vi.hoisted(() => ({ oauthLogin: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ provider: 'google' }),
  useSearchParams: () => new URLSearchParams('code=c&state=s'),
  useRouter: () => ({ replace }),
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ oauthLogin, isAuthenticated: false }) }));

const open = () => {
  sessionStorage.setItem('oauth_state', 's');
  render(<NextIntlClientProvider locale="en" messages={messages}><OAuthCallbackPage /><Toaster /></NextIntlClientProvider>);
};

describe('Google/LinkedIn sign-in that removed an older password', () => {
  beforeEach(() => { useToastStore.setState({ toasts: [] }); vi.clearAllMocks(); });

  it('says so until the member closes it or goes to the settings', async () => {
    oauthLogin.mockResolvedValue({ passwordRemoved: true });
    open();
    expect(await screen.findByText('Your old password was removed')).toBeInTheDocument();
    vi.useFakeTimers();
    act(() => { vi.advanceTimersByTime(60_000); });
    vi.useRealTimers();
    const link = screen.getByRole('link', { name: 'Set a new password' });
    expect(link).toHaveAttribute('href', '/settings#password');
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    await waitFor(() => expect(screen.queryByText('Your old password was removed')).toBeNull());
  });

  it('stays quiet after any other sign-in', async () => {
    oauthLogin.mockResolvedValue({});
    open();
    await waitFor(() => expect(oauthLogin).toHaveBeenCalled());
    await act(async () => {});
    expect(useToastStore.getState().toasts).toEqual([]);
    expect(replace).not.toHaveBeenCalled();
  });

  it('still returns to the sign-in page when it fails', async () => {
    oauthLogin.mockRejectedValue(new Error('x'));
    open();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login?error=oauth_failed'));
  });
});
