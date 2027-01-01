import 'reflect-metadata';
import { readdirSync } from 'fs';
import { join } from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { RequestMethod } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../auth/guards/jwt-auth.guard';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';

// #154: the global guard asks for a sign-in unless a route says otherwise. This list
// makes each exception a decision: a new public route has to be added here on purpose.
const PUBLIC_ROUTES: Record<string, string> = {
  'GET /calendar/:token/feed.ics': 'the secret token in the address',
  'GET /calendar/all/:token/feed.ics': 'the secret token in the address',
  'GET /categories': 'public content',
  'GET /categories/:slug': 'public content',
  'GET /family/devices/current': 'family device cookie',
  'GET /health': 'no data',
  'GET /platform/branding': 'name and look of the sign-in page',
  'GET /platform/trailer': 'video an admin chose for visitors',
  'GET /testimonials': 'approved testimonials only',
  'POST /app-connections': 'the short code shown to a signed-in member',
  'POST /auth/login': 'password',
  'POST /auth/logout': 'refresh cookie',
  'POST /auth/oauth/google': 'provider code',
  'POST /auth/oauth/linkedin': 'provider code',
  'POST /auth/password-reset/confirm': 'single-use token',
  'POST /auth/password-reset/request': 'same answer for every address',
  'POST /auth/refresh': 'refresh cookie',
  'POST /auth/register': 'instance setting',
  'POST /auth/register/verify': 'single-use token',
  'POST /billing/webhook': 'provider signature',
  'POST /family/devices/current/picker': 'family device cookie',
  'POST /family/devices/current/refresh': 'family device cookie',
  'POST /family/devices/current/select': 'family device cookie',
  'POST /family/devices/current/unlock': 'family device cookie and password',
  'POST /gamification/issuer/events': 'issuer key',
  'POST /gamification/issuer/spends': 'issuer key',
  'POST /gdpr/consent/anonymous': 'cookie choice before sign-in',
};
/** Routes that test a password, code or single-use token. */
const GUESSABLE = [
  'POST /auth/login', 'POST /auth/oauth/google', 'POST /auth/oauth/linkedin', 'POST /auth/password-reset/confirm',
  'POST /auth/password-reset/request', 'POST /auth/register', 'POST /auth/register/verify', 'POST /auth/family-device',
  'POST /family/devices/current/unlock', 'POST /family/profiles', 'PATCH /family/profiles/:id', 'DELETE /family/profiles/:id',
  'POST /users/me/password',
];
/** Routes that publish, notify or store files for a member. */
const CONTENT = [
  'POST /posts', 'POST /posts/:id/comments', 'POST /posts/:id/report', 'POST /messages/conversations/:userId',
  'POST /messages/conversations/:id/messages', 'POST /testimonials', 'POST /testimonials/:id/comments', 'POST /learning-groups',
  'POST /learning-groups/:id/members', 'POST /learning-groups/:id/messages', 'POST /uploads/image', 'POST /uploads/file', 'POST /users/me/avatar',
];

type Route = { public: boolean; roles?: string[]; auth?: number; limit?: number; ttl?: number };
const controllers = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? controllers(join(dir, entry.name)) : entry.name.endsWith('.controller.ts') ? [join(dir, entry.name)] : []);

describe('access to every API route (#154)', () => {
  const routes: Record<string, Route> = {};
  beforeAll(async () => {
    for (const file of controllers(join(__dirname, '..'))) {
      for (const controller of Object.values(await import(file)) as { prototype: Record<string, unknown> }[]) {
        const prefix = typeof controller === 'function' ? Reflect.getMetadata('path', controller) : undefined;
        if (typeof prefix !== 'string') continue;
        for (const name of Object.getOwnPropertyNames(controller.prototype).filter((n) => n !== 'constructor')) {
          const handler = controller.prototype[name] as object;
          const path = typeof handler === 'function' ? Reflect.getMetadata('path', handler) : undefined;
          if (typeof path !== 'string') continue;
          const meta = (key: string) => Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, controller);
          const url = '/' + [prefix, path].join('/').split('/').filter(Boolean).join('/');
          routes[`${RequestMethod[Reflect.getMetadata('method', handler)]} ${url}`] = {
            public: !!meta(IS_PUBLIC_KEY), roles: meta(ROLES_KEY),
            auth: meta('THROTTLER:LIMITauth'), limit: meta('THROTTLER:LIMITdefault'), ttl: meta('THROTTLER:TTLdefault'),
          };
        }
      }
    }
  }, 60_000);

  it('is public only where it is listed', () => {
    expect(Object.keys(routes).length).toBeGreaterThan(200);
    expect(Object.keys(routes).filter((r) => routes[r].public).sort()).toEqual(Object.keys(PUBLIC_ROUTES).sort());
  });

  it('needs the admin role in every admin area', () => {
    const admin = Object.keys(routes).filter((r) => /\/admin(\/|$)|\/covers\//.test(r));
    expect(admin.length).toBeGreaterThan(30);
    expect(admin.filter((r) => routes[r].roles?.join() !== 'ADMIN')).toEqual([]);
  });

  it('limits guesses to ten in a quarter of an hour', () => {
    expect(GUESSABLE.filter((r) => !((routes[r]?.auth ?? Infinity) <= 10))).toEqual([]);
  });

  it('limits what a member can publish, send or upload', () => {
    expect(CONTENT.filter((r) => !((routes[r]?.limit ?? Infinity) <= 120 && routes[r].ttl === 600_000))).toEqual([]);
  });
});
