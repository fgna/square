import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { CAPABILITIES, OPT_IN_CAPABILITIES, parseCapabilities, disabledApiCapability } from '../apps/api/src/config/capabilities.ts';
import { parseCapabilities as parseWeb, isPathEnabled } from '../apps/web/src/lib/capabilities.ts';

test('API and Web agree for defaults, identity-only and each capability', () => {
  for (const value of [undefined, '', ...CAPABILITIES, ...OPT_IN_CAPABILITIES, 'events,courses']) {
    assert.deepEqual([...parseCapabilities(value)].sort(), [...parseWeb(value)].sort());
  }
  assert.throws(() => parseCapabilities('typo'));
  assert.throws(() => parseWeb('typo'));
});

test('reports, moderation and member settings enforce their own capability', () => {
  const cases = [
    ['/api/admin/reports/posts', 'feed'],
    ['/api/admin/moderation', 'feed'],
    ['/api/admin/reports/events', 'events'],
    ['/api/admin/reports/course-progress', 'courses'],
    ['/api/users/me/announcement-emails', 'feed'],
    ['/api/users/me/event-reminders', 'events'],
    ['/api/users/me/calendar-invites', 'events'],
    ['/api/users/me/journal-reminder', 'journal'],
  ];
  for (const [path, cap] of cases) {
    assert.equal(disabledApiCapability(path, parseCapabilities('')), cap);
    assert.equal(disabledApiCapability(path, parseCapabilities(cap)), undefined);
  }
  assert.equal(disabledApiCapability('/api/admin/reports/members', parseCapabilities('')), undefined);
  assert.equal(isPathEnabled('/admin/reports', parseWeb('')), true);
  assert.equal(isPathEnabled('/admin/moderation', parseWeb('')), false);
});

test('deployment preflight fails on mismatch or invalid options', () => {
  const run = (api, web) => spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/check-capabilities.mjs'], {
    env: { ...process.env, SQUARE_CAPABILITIES: api, NEXT_PUBLIC_SQUARE_CAPABILITIES: web },
  }).status;
  assert.equal(run('feed,courses', 'courses,feed'), 0);
  assert.equal(run('', ''), 0);
  assert.equal(run('feed', 'courses'), 1);
  assert.equal(run('typo', 'typo'), 1);
});
