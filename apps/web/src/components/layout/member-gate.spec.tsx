import { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { useAuthStore } from '@/store/auth.store';
import { MemberGate } from './member-gate';

const user = { id: 'synthetic-1', name: 'Synthetic Member', email: 'member@example.invalid', role: 'MEMBER' } as never;
const tree = () => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <MemberGate><p>frame</p></MemberGate>
  </NextIntlClientProvider>
);

describe('MemberGate', () => {
  const replace = vi.fn();
  let root: Root | undefined;
  let box: HTMLDivElement;
  let recovered: unknown[];

  beforeEach(() => {
    vi.useFakeTimers();
    replace.mockClear();
    recovered = [];
    vi.stubGlobal('location', { pathname: '/p/journal', search: '?week=2', replace });
    box = document.createElement('div');
    document.body.append(box);
  });
  afterEach(() => {
    act(() => root?.unmount());
    box.remove();
    useAuthStore.getState().clearAuth();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // The server never knows the member; the browser does from its first render on.
  function open(signedIn: boolean) {
    useAuthStore.getState().clearAuth();
    box.innerHTML = renderToString(tree());
    expect(box.textContent).not.toContain('frame');
    if (signedIn) useAuthStore.getState().setAuth(user);
    act(() => {
      root = hydrateRoot(box, tree(), { onRecoverableError: (error) => recovered.push(error) });
    });
  }

  it('shows the frame to a signed-in member without a hydration mismatch', () => {
    open(true);
    expect(box.textContent).toBe('frame');
    expect(recovered).toEqual([]);
    expect(replace).not.toHaveBeenCalled();
  });

  it('asks for the sign-in when only the session cookie is left, and removes that cookie', () => {
    document.cookie = 'auth-session=1; path=/';
    useAuthStore.setState({ user: null, isAuthenticated: false });
    box.innerHTML = renderToString(tree());
    act(() => {
      root = hydrateRoot(box, tree());
    });
    expect(box.textContent).not.toContain('frame');
    expect(document.cookie).not.toContain('auth-session');
    expect(replace).toHaveBeenCalledWith('/login?from=%2Fp%2Fjournal%3Fweek%3D2');
  });

  it('leaves the next page to a sign-out, and is only the way out if that never loads', () => {
    open(true);
    act(() => useAuthStore.getState().clearAuth());
    expect(box.textContent).not.toContain('frame');
    expect(box.querySelector('[role=status]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(7000));
    expect(replace).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2000));
    expect(replace.mock.calls).toEqual([['/login']]);
  });
});
