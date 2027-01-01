export enum Role {
  ADMIN = 'ADMIN',
  MEMBER = 'MEMBER',
}

export interface User {
  id: string;
  email: string;
  name: string;
  bio?: string | null;
  avatarUrl?: string | null;
  role: Role;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile extends User {
  postCount?: number;
  courseCount?: number;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  avatarUrl?: string | null;
  membershipTier?: string;
  /** #113: true while a managed child profile is active on a family device. */
  profile?: { managed: boolean };
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface LoginResponse {
  user: AuthUser;
  accessToken: string;
  refreshToken?: string; // no longer in body — moved to httpOnly cookie (HAR-001)
  /** Google/LinkedIn sign-in only: an older password was removed because the address had never been confirmed. */
  passwordRemoved?: boolean;
}
