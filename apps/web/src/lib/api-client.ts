import axios, { AxiosInstance, InternalAxiosRequestConfig, AxiosResponse } from 'axios';
import { useAuthStore } from '@/store/auth.store';
import { beginSignIn, finishPendingSignOut } from './pending-sign-out';
import { markSessionEnded } from './session-ended';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

// Access token lives only in this module-level closure — never in localStorage,
// never in global Zustand state. XSS cannot enumerate it via React devtools or
// the Zustand store API. It is lost on page reload and silently re-acquired via
// the httpOnly refresh_token cookie on the first 401.
let _accessToken: string | null = null;

export function setAccessToken(token: string): void {
  _accessToken = token;
}

export function clearAccessToken(): void {
  _accessToken = null;
}

/** True while a managed child profile is active on this family device (#113). */
export function isChildSession(): boolean {
  return useAuthStore.getState().user?.profile?.managed === true;
}

export const apiClient: AxiosInstance = axios.create({
  baseURL: `${API_URL}/api`,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
  withCredentials: true,
});

/** Requests that can open a session, with a function to report their outcome. */
const SIGN_IN = /\/auth\/(login|register|register\/verify|oauth\/google|oauth\/linkedin)(?:\?|$)/;
const signIns = new WeakMap<object, (signedIn: boolean) => void>();

function finishSignIn(config: object | undefined, signedIn: boolean): void {
  if (!config) return;
  signIns.get(config)?.(signedIn);
  signIns.delete(config);
}

// Request interceptor — attach access token from closure
apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    if (SIGN_IN.test(config.url ?? '')) signIns.set(config, await beginSignIn());
    else await finishPendingSignOut();
    if (_accessToken) {
      config.headers.Authorization = `Bearer ${_accessToken}`;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

// Response interceptor — handle 401 and silent refresh
let isRefreshing = false;
let failedQueue: Array<{ resolve: (value: unknown) => void; reject: (reason?: unknown) => void }> =
  [];

function processQueue(error: unknown, token: string | null = null) {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error) {
      reject(error);
    } else {
      resolve(token);
    }
  });
  failedQueue = [];
}

apiClient.interceptors.response.use(
  (response: AxiosResponse) => {
    finishSignIn(response.config, Boolean(response.data?.accessToken));
    return response;
  },
  async (error) => {
    const originalRequest = error.config;
    finishSignIn(originalRequest, false);

    // Public authentication failures are credentials errors, not expired sessions.
    // Never attempt cookie refresh or redirect while signing in or registering.
    const isPublicAuthRequest = /\/auth\/(login|register|register\/verify|oauth\/google|oauth\/linkedin|password-reset\/request|password-reset\/confirm)(?:\?|$)/.test(originalRequest?.url ?? '') ||
      // The family device's own routes (#113) answer for the device cookie, not for a session.
      /\/family\/devices\/current(?:\/(?:select|picker|unlock))?(?:\?|$)/.test(originalRequest?.url ?? '');
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isPublicAuthRequest) {
      // Don't attempt refresh on the refresh endpoint itself (prevents infinite loop)
      if (originalRequest.url?.includes('/auth/refresh')) {
        const { clearAuth } = useAuthStore.getState();
        clearAccessToken();
        clearAuth();
        if (typeof window !== 'undefined') {
          markSessionEnded('refresh-rejected', 401);
          window.location.href = '/login';
        }
        return Promise.reject(error);
      }

      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return apiClient(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;

      const { clearAuth } = useAuthStore.getState();
      // A child profile (#113) has no refresh cookie: the family device mints its next token.
      const childSession = isChildSession();
      // The profile this tab acts as. A refresh must never hand its pending
      // request to another profile that the device has switched to since (#113).
      const tabProfileId = childSession ? useAuthStore.getState().user?.id : undefined;

      // The auth store may not have rehydrated when the first protected request
      // returns 401 after a hard reload. The httpOnly cookie is the authority;
      // attempt refresh even if the in-memory store currently says signed out.
      isRefreshing = true;

      try {
        // The httpOnly refresh_token cookie is sent automatically via withCredentials.
        const response = await axios.post(
          childSession ? `${API_URL}/api/family/devices/current/refresh` : `${API_URL}/api/auth/refresh`,
          {},
          { withCredentials: true },
        );

        if (childSession && (!tabProfileId || response.data.profile?.id !== tabProfileId)) {
          // The device now serves a different profile: do not replay this tab's
          // writes under that identity. Drop them and return to the picker.
          const switched = new Error('The active profile changed on this device');
          processQueue(switched, null);
          clearAccessToken();
          clearAuth();
          if (typeof window !== 'undefined') {
            window.location.href = '/profiles';
          }
          return Promise.reject(switched);
        }

        const newAccessToken: string = response.data.accessToken;
        setAccessToken(newAccessToken);
        processQueue(null, newAccessToken);

        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError, null);
        // Only a rejected session ends it. A throttled refresh (429), a server
        // error or a dropped connection keeps the member signed in; the next
        // request tries again.
        const status = (refreshError as { response?: { status?: number } })?.response?.status;
        if (status === 401 || status === 403) {
          clearAccessToken();
          clearAuth();
          if (typeof window !== 'undefined') {
            // A child whose profile was switched, paused or removed goes back to the picker.
            if (!childSession) markSessionEnded('refresh-rejected', status);
            window.location.href = childSession ? '/profiles' : '/login';
          }
        }
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  },
);

export default apiClient;
