import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import axios, { type AxiosAdapter } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/auth.store';
import { SIGN_OUT_PENDING, finishPendingSignOut } from './pending-sign-out';

const post = vi.spyOn(axios, 'post');
type Session = { currentUser(): { id: string; name: string; managed: boolean } | null; signOut(): boolean };
// The page file is plain JavaScript in public/; run exactly that file.
const source = readFileSync(join(__dirname, '../../public/offline-session.js'), 'utf8').replaceAll('export function', 'function');
const session = new Function(`${source}; return { currentUser, signOut };`)() as Session;

const signIn = (managed: boolean) =>
  useAuthStore.getState().setAuth({ id: 'u1', name: 'Ada', role: 'MEMBER', email: '', profile: { managed } } as never);

describe('signing out without a connection', () => {
  beforeEach(() => {
    post.mockReset();
    useAuthStore.getState().clearAuth();
    window.localStorage.clear();
  });

  it('reads the person the Core stored and forgets them at once', () => {
    signIn(false);
    expect(session.currentUser()).toEqual({ id: 'u1', name: 'Ada', managed: false });
    expect(document.cookie).toContain('auth-session=1');
    expect(session.signOut()).toBe(true);
    expect(session.currentUser()).toBeNull();
    expect(document.cookie).not.toContain('auth-session=1');
    expect(document.cookie).not.toContain('user-role');
    expect(window.localStorage.getItem(SIGN_OUT_PENDING)).toBe('1');
  });

  it('leaves a child profile alone', () => {
    signIn(true);
    expect(session.signOut()).toBe(false);
    expect(session.currentUser()?.managed).toBe(true);
    expect(window.localStorage.getItem(SIGN_OUT_PENDING)).toBeNull();
  });

  it('does nothing without a pending sign-out', async () => {
    await finishPendingSignOut();
    expect(post).not.toHaveBeenCalled();
  });

  it('ends the server session once for simultaneous requests', async () => {
    window.localStorage.setItem(SIGN_OUT_PENDING, '1');
    post.mockResolvedValue({ data: {} });
    await Promise.all([finishPendingSignOut(), finishPendingSignOut()]);
    await finishPendingSignOut();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatch(/\/api\/auth\/logout$/);
    expect(window.localStorage.getItem(SIGN_OUT_PENDING)).toBeNull();
  });

  it('stays pending while the server is out of reach, then tries again', async () => {
    window.localStorage.setItem(SIGN_OUT_PENDING, '1');
    post.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue({ data: {} });
    await expect(finishPendingSignOut()).rejects.toThrow('Network Error');
    expect(window.localStorage.getItem(SIGN_OUT_PENDING)).toBe('1');
    await finishPendingSignOut();
    expect(window.localStorage.getItem(SIGN_OUT_PENDING)).toBeNull();
  });

  it('makes a sign-in wait until the old session has ended', async () => {
    const { apiClient } = await import('./api-client');
    const order: string[] = [];
    window.localStorage.setItem(SIGN_OUT_PENDING, '1');
    post.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push('logout');
      return { data: {} };
    });
    const adapter: AxiosAdapter = async (config) => {
      order.push('login');
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
    };
    await apiClient.post('/auth/login', {}, { adapter });
    expect(order).toEqual(['logout', 'login']);

    window.localStorage.setItem(SIGN_OUT_PENDING, '1');
    post.mockRejectedValue(new Error('Network Error'));
    await expect(apiClient.post('/auth/login', {}, { adapter })).rejects.toThrow('Network Error');
    expect(order).toEqual(['logout', 'login']);
  });
});
