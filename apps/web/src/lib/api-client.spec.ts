import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock axios before importing api-client
vi.mock('axios', async () => {
  const actual = await vi.importActual<typeof import('axios')>('axios');
  const requestInterceptors: Array<(c: any) => any> = [];
  const responseInterceptors: Array<[(r: any) => any, (e: any) => any]> = [];

  const mockInstance = {
    interceptors: {
      request: {
        use: vi.fn((fn: (c: any) => any) => { requestInterceptors.push(fn); return 0; }),
        _handlers: requestInterceptors,
      },
      response: {
        use: vi.fn((ok: (r: any) => any, err: (e: any) => any) => {
          responseInterceptors.push([ok, err]); return 0;
        }),
        _handlers: responseInterceptors,
      },
    },
    defaults: { headers: { common: {} } },
    _requestInterceptors: requestInterceptors,
    _responseInterceptors: responseInterceptors,
  };

  return {
    ...actual,
    default: {
      ...actual.default,
      create: vi.fn(() => mockInstance),
      post: vi.fn(),
    },
  };


});

vi.mock('@/store/auth.store', () => ({
  useAuthStore: {
    getState: vi.fn(() => ({
      isAuthenticated: false,
      clearAuth: vi.fn(),
    })),
  },
}));

describe('api-client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('creates an axios instance with JSON content type and 30s timeout', async () => {
    const axios = (await import('axios')).default;
    await import('./api-client');
    expect(axios.create).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        timeout: 30000,
        withCredentials: true,
      }),
    );
  });

  it('registers request and response interceptors', async () => {
    const mod = await import('./api-client');
    const client = mod.default;
    expect(client.interceptors.request.use).toHaveBeenCalled();
    expect(client.interceptors.response.use).toHaveBeenCalled();
  });

  describe('request interceptor', () => {
    it('attaches Bearer token when setAccessToken was called', async () => {
      const mod = await import('./api-client');
      mod.setAccessToken('test-token');

      const calls = vi.mocked(mod.default.interceptors.request.use).mock.calls as any;
      const [interceptorFn] = calls[calls.length - 1]; // latest registration
      const config = { headers: {} };
      const result = await interceptorFn(config);
      expect(result.headers.Authorization).toBe('Bearer test-token');

      mod.clearAccessToken();
    });

    it('leaves Authorization unset when clearAccessToken was called', async () => {
      const mod = await import('./api-client');
      mod.clearAccessToken();

      const calls = vi.mocked(mod.default.interceptors.request.use).mock.calls as any;
      const [interceptorFn] = calls[calls.length - 1]; // latest registration
      const config = { headers: {} };
      const result = await interceptorFn(config);
      expect(result.headers.Authorization).toBeUndefined();
    });
  });
  describe('response interceptor session recovery', () => {
    it('preserves login 401 errors without attempting token refresh', async () => {
      const axios = (await import('axios')).default;
      const mod = await import('./api-client');
      const calls = vi.mocked(mod.default.interceptors.response.use).mock.calls as any;
      const errorHandler = calls[calls.length - 1][1];
      const error = { response: { status: 401 }, config: { url: '/auth/login', headers: {} } };
      await expect(errorHandler(error)).rejects.toBe(error);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('attempts cookie refresh even before persisted auth state rehydrates', async () => {
      const axios = (await import('axios')).default;
      const mod = await import('./api-client');
      const calls = vi.mocked(mod.default.interceptors.response.use).mock.calls as any;
      const errorHandler = calls[calls.length - 1][1];
      const error = { response: { status: 401 }, config: { url: '/members/me', headers: {} } };
      vi.mocked(axios.post).mockRejectedValueOnce(new Error('No refresh cookie'));
      // JSDOM reports full-page navigation as not implemented. Suppress only
      // that expected diagnostic while preserving other console errors.
      const originalError = console.error;
      const stderr = vi.spyOn(console, 'error').mockImplementation((...args) => {
        if (String(args[0]).includes('Not implemented: navigation')) return;
        originalError(...args);
      });
      try {
        await expect(errorHandler(error)).rejects.toThrow('No refresh cookie');
      } finally {
        stderr.mockRestore();
      }
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/api/auth/refresh'),
        {},
        { withCredentials: true },
      );
    });
    it('refreshes a child profile through the family device, not the adult cookie (#113)', async () => {
      const axios = (await import('axios')).default;
      const { useAuthStore } = await import('@/store/auth.store');
      vi.mocked(useAuthStore.getState).mockReturnValue({ isAuthenticated: true, clearAuth: vi.fn(), user: { id: 'child-a', profile: { managed: true } } } as any);
      const mod = await import('./api-client');
      const calls = vi.mocked(mod.default.interceptors.response.use).mock.calls as any;
      const errorHandler = calls[calls.length - 1][1];
      vi.mocked(axios.post).mockResolvedValueOnce({ data: { accessToken: 'child-2', profile: { id: 'child-a', managed: true } } });
      // The retry itself needs a real client; only the refresh target matters here.
      await errorHandler({ response: { status: 401 }, config: { url: '/p/journal/2026-12-01', headers: {} } }).catch(() => undefined);
      expect(axios.post).toHaveBeenCalledWith(expect.stringContaining('/api/family/devices/current/refresh'), {}, { withCredentials: true });
      expect(axios.post).not.toHaveBeenCalledWith(expect.stringContaining('/api/auth/refresh'), expect.anything(), expect.anything());
    });

    it('never replays a child write under another profile after a device switch (#113)', async () => {
      const axios = (await import('axios')).default;
      const { useAuthStore } = await import('@/store/auth.store');
      const clearAuth = vi.fn();
      // This tab still acts as child A; the device has switched to child B meanwhile.
      vi.mocked(useAuthStore.getState).mockReturnValue({ isAuthenticated: true, clearAuth, user: { id: 'child-a', profile: { managed: true } } } as any);
      const mod = await import('./api-client');
      const calls = vi.mocked(mod.default.interceptors.response.use).mock.calls as any;
      const errorHandler = calls[calls.length - 1][1];
      vi.mocked(axios.post).mockResolvedValueOnce({ data: { accessToken: 'child-b-token', profile: { id: 'child-b', managed: true } } });
      const request = { url: '/p/journal/2026-12-01', method: 'post', headers: {} as Record<string, string> };
      await expect(errorHandler({ response: { status: 401 }, config: request })).rejects.toThrow('The active profile changed on this device');
      expect(request.headers.Authorization).toBeUndefined();
      expect(clearAuth).toHaveBeenCalled();
    });

    it('does not replay a child write when the refresh names no profile (#113)', async () => {
      const axios = (await import('axios')).default;
      const { useAuthStore } = await import('@/store/auth.store');
      vi.mocked(useAuthStore.getState).mockReturnValue({ isAuthenticated: true, clearAuth: vi.fn(), user: { id: 'child-a', profile: { managed: true } } } as any);
      const mod = await import('./api-client');
      const calls = vi.mocked(mod.default.interceptors.response.use).mock.calls as any;
      const errorHandler = calls[calls.length - 1][1];
      vi.mocked(axios.post).mockResolvedValueOnce({ data: { accessToken: 'unknown-token' } });
      const request = { url: '/p/activity', method: 'post', headers: {} as Record<string, string> };
      await expect(errorHandler({ response: { status: 401 }, config: request })).rejects.toThrow('The active profile changed on this device');
      expect(request.headers.Authorization).toBeUndefined();
    });

    it('treats the family device routes as public: no refresh on their 401 (#113)', async () => {
      const axios = (await import('axios')).default;
      const mod = await import('./api-client');
      const calls = vi.mocked(mod.default.interceptors.response.use).mock.calls as any;
      const errorHandler = calls[calls.length - 1][1];
      for (const url of ['/family/devices/current', '/family/devices/current/select', '/family/devices/current/unlock']) {
        const error = { response: { status: 401 }, config: { url, headers: {} } };
        await expect(errorHandler(error)).rejects.toBe(error);
      }
      expect(axios.post).not.toHaveBeenCalled();
    });

    async function refreshFailure(refreshError: unknown) {
      const axios = (await import('axios')).default;
      const { useAuthStore } = await import('@/store/auth.store');
      const clearAuth = vi.fn();
      vi.mocked(useAuthStore.getState).mockReturnValue({ isAuthenticated: true, clearAuth } as any);
      const mod = await import('./api-client');
      mod.setAccessToken('old-token');
      const calls = vi.mocked(mod.default.interceptors.response.use).mock.calls as any;
      const errorHandler = calls[calls.length - 1][1];
      vi.mocked(axios.post).mockRejectedValueOnce(refreshError);
      const originalError = console.error;
      const stderr = vi.spyOn(console, 'error').mockImplementation((...args) => {
        if (String(args[0]).includes('Not implemented: navigation')) return;
        originalError(...args);
      });
      try {
        await expect(errorHandler({ response: { status: 401 }, config: { url: '/members/me', headers: {} } })).rejects.toBe(refreshError);
      } finally {
        stderr.mockRestore();
      }
      return { clearAuth };
    }

    it.each([429, 500, 502])('keeps the session when refresh fails with %d', async status => {
      const { clearAuth } = await refreshFailure({ response: { status } });
      expect(clearAuth).not.toHaveBeenCalled();
    });

    it('keeps the session when the refresh request never reaches the server', async () => {
      const { clearAuth } = await refreshFailure(new Error('Network Error'));
      expect(clearAuth).not.toHaveBeenCalled();
    });

    it.each([401, 403])('signs out when the server rejects the refresh with %d', async status => {
      const { clearAuth } = await refreshFailure({ response: { status } });
      expect(clearAuth).toHaveBeenCalled();
    });
  });
});
