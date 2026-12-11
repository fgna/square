import { SetMetadata } from '@nestjs/common';

/**
 * Managed child profiles (#113): shared constants and the acting context a child
 * access token carries.
 */

/** Marks a route a child profile may call. Every other route is denied in child context. */
export const ALLOW_IN_CHILD_CONTEXT_KEY = 'allowInChildContext';
export const AllowInChildContext = () => SetMetadata(ALLOW_IN_CHILD_CONTEXT_KEY, true);

/**
 * Kept on the authenticated user under a symbol, so it is never serialised into
 * a response and plugins reading CurrentUser() do not see the guardian.
 */
export const CHILD_CONTEXT = Symbol('childContext');

export interface ChildContext {
  guardianId: string;
  deviceId: string;
}

/** Claims of a child access token, minted only by FamilyService.select(). */
export interface ChildTokenClaims {
  sub: string;
  /** Guardian id. */
  act: string;
  /** ProfileDevice id. */
  dev: string;
  /** ProfileDevice version at minting time; a switch makes the token stale. */
  cv: number;
  ctx: 'child';
  role: 'MEMBER';
}

export function childContextOf(user: unknown): ChildContext | undefined {
  return user && typeof user === 'object' ? (user as Record<symbol, ChildContext | undefined>)[CHILD_CONTEXT] : undefined;
}

// Decisions D3 (docs/design/MANAGED-CHILD-PROFILES.md).
export const MAX_PROFILES_PER_GUARDIAN = 6;
export const DEVICE_IDLE_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;
export const CHILD_ACCESS_TOKEN_TTL = '15m';

export const FAMILY_COOKIE = 'family_device';
export const FAMILY_COOKIE_PATH = '/api/family';

/** Built-in avatars a profile can choose; served by the web app from /profile-avatars/<key>.svg. */
export const PROFILE_AVATARS = ['fox', 'owl', 'bear', 'cat', 'frog', 'panda', 'lion', 'rabbit'] as const;
export type ProfileAvatar = (typeof PROFILE_AVATARS)[number];
export const avatarUrlFor = (key: ProfileAvatar) => `/profile-avatars/${key}.svg`;
