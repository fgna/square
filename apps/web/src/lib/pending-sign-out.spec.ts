import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import axios, { type AxiosAdapter } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  afterEach(() => vi.useRealTimers());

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

  it('lets a sign-in pass when the server refuses the old sign-out', async () => {
    const { apiClient } = await import('./api-client');
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    window.localStorage.setItem(SIGN_OUT_PENDING, '1');
    post.mockRejectedValue(Object.assign(new Error('429'), { response: { status: 429 } }));
    const order: string[] = [];
    const answer = (data: object): AxiosAdapter => async (config) => {
      order.push(config.url!);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };

    // Other requests ask once and then leave the server alone for a while.
    await expect(apiClient.get('/branding', { adapter: answer({}) })).rejects.toThrow('429');
    await expect(apiClient.get('/branding', { adapter: answer({}) })).rejects.toThrow('429');
    expect(post).toHaveBeenCalledTimes(1);

    // A sign-in that opens no session changes nothing.
    await apiClient.post('/auth/login', {}, { adapter: answer({}) });
    expect(window.localStorage.getItem(SIGN_OUT_PENDING)).toBe('1');

    // Even once the pause is over, a request made meanwhile does not end the new session.
    const signIn = apiClient.post('/auth/login', {}, { adapter: answer({ accessToken: 'a' }) });
    await new Promise((resolve) => setTimeout(resolve, 1));
    vi.setSystemTime(Date.now() + 600_000);
    const other = apiClient.get('/branding', { adapter: answer({}) });
    await Promise.all([signIn, other]);
    expect(order).toEqual(['/auth/login', '/auth/login', '/branding']);
    expect(post).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(SIGN_OUT_PENDING)).toBeNull();
  });

  it('asks again after the pause', async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    window.localStorage.setItem(SIGN_OUT_PENDING, '1');
    post.mockRejectedValueOnce(Object.assign(new Error('500'), { response: { status: 500 } })).mockResolvedValue({ data: {} });
    await expect(finishPendingSignOut()).rejects.toThrow('500');
    vi.setSystemTime(Date.now() + 121_000);
    await finishPendingSignOut();
    expect(post).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem(SIGN_OUT_PENDING)).toBeNull();
  });
});
