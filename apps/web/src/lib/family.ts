import type { AuthUser } from '@community/shared';
import apiClient, { clearAccessToken, setAccessToken } from '@/lib/api-client';
import { useAuthStore } from '@/store/auth.store';
import { webPlugins } from '@/plugins/registry.generated';
import { isPathEnabled } from '@/lib/capabilities';

/**
 * Managed child profiles on a family device (#113). The API decides what a
 * child may do (default deny); the web client only shows the same: the
 * plugins that opted in with "childProfiles": true, and the picker.
 */

/** Must match PROFILE_AVATARS in apps/api/src/family/child-context.ts. */
export const PROFILE_AVATARS = ['fox', 'owl', 'bear', 'cat', 'frog', 'panda', 'lion', 'rabbit'] as const;
export type ProfileAvatar = (typeof PROFILE_AVATARS)[number];
export const avatarUrlFor = (key: ProfileAvatar) => `/profile-avatars/${key}.svg`;
export const avatarKeyOf = (url: string | null | undefined): ProfileAvatar | undefined =>
  PROFILE_AVATARS.find((key) => url === avatarUrlFor(key));

export const PICKER_PATH = '/profiles';

export interface ChildNavItem {
  href: string;
  messageKey: string;
}

type PluginList = { id: string; nav: { path: string; labelKey: string }[]; bundled?: true; childProfiles?: true }[];

/** Navigation for a child: only plugins that opted in, and only when enabled on this instance. */
export function childNavItems(plugins: PluginList = webPlugins): ChildNavItem[] {
  return plugins
    .filter((p) => p.childProfiles && isPathEnabled('/p/' + p.id))
    .flatMap(({ id, nav, bundled }) =>
      nav.map(({ path, labelKey }) => ({
        href: path ? `/p/${id}/${path}` : `/p/${id}`,
        messageKey: bundled ? labelKey : `plugin.${id}.${labelKey}`,
      })),
    );
}

/** Where a child lands after picking a profile. */
export function childStartPath(plugins: PluginList = webPlugins): string {
  return childNavItems(plugins)[0]?.href ?? PICKER_PATH;
}

/** Pages a child may open: the picker and the opted-in plugins. */
export function isChildPath(path: string, plugins: PluginList = webPlugins): boolean {
  if (path === PICKER_PATH) return true;
  return plugins.some((p) => p.childProfiles && isPathEnabled('/p/' + p.id) && (path === `/p/${p.id}` || path.startsWith(`/p/${p.id}/`)));
}

export interface PickerState {
  activeId: string | null;
  profiles: { id: string; name: string; avatarUrl: string | null }[];
}

export const familyDevice = {
  state: () => apiClient.get<PickerState>('/family/devices/current').then((r) => r.data),

  /** Picks a profile; the child token stays in memory only, like the adult one. */
  async select(profileId: string): Promise<AuthUser> {
    const { data } = await apiClient.post('/family/devices/current/select', { profileId });
    setAccessToken(data.accessToken);
    const user: AuthUser = {
      id: data.profile.id,
      name: data.profile.name,
      avatarUrl: data.profile.avatarUrl,
      // Profiles have no email address; the type predates them.
      email: '',
      role: 'MEMBER' as AuthUser['role'],
      profile: { managed: true },
    };
    useAuthStore.getState().setAuth(user);
    return user;
  },

  /** Parent unlock with the account password: a normal adult session replaces family mode. */
  async unlock(password: string): Promise<AuthUser> {
    const { data } = await apiClient.post('/family/devices/current/unlock', { password });
    setAccessToken(data.accessToken);
    const user: AuthUser = { ...data.user, profile: { managed: false } };
    useAuthStore.getState().setAuth(user);
    return user;
  },
};

/**
 * Ends the child's session on this device and returns to the picker. The
 * device drops the current profile first, so a token still in flight stops
 * working. A full page load then discards the access token, the React Query
 * cache and every other in-memory state of the previous profile.
 */
export async function backToPicker(): Promise<void> {
  try {
    await apiClient.post('/family/devices/current/picker');
  } catch {
    // The device may already be gone; the picker page says so.
  }
  forgetSession();
  window.location.href = PICKER_PATH;
}

/** Clears everything this tab keeps about the current person. */
export function forgetSession(): void {
  clearAccessToken();
  useAuthStore.getState().clearAuth();
  try {
    window.sessionStorage.clear();
  } catch {
    // Storage can be unavailable (private mode); nothing to clear then.
  }
}

/** The adult hands this browser to the children: family mode starts and the adult session ends. */
export async function startFamilyMode(password: string): Promise<void> {
  // Under /api/auth: the browser sends the refresh cookie there, so the server revokes this device's adult session.
  await apiClient.post('/auth/family-device', { password });
  forgetSession();
  window.location.href = PICKER_PATH;
}
