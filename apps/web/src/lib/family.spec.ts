import { describe, expect, it } from 'vitest';
import { avatarKeyOf, avatarUrlFor, childNavItems, childStartPath, isChildPath, PICKER_PATH, PROFILE_AVATARS } from './family';

// #113: a child sees only plugins that opted in with "childProfiles": true.
const plugins = [
  { id: 'journal', nav: [{ path: '', labelKey: 'nav.journal' }], bundled: true as const, childProfiles: true as const },
  { id: 'quiz', nav: [{ path: 'play', labelKey: 'nav.play' }], childProfiles: true as const },
  { id: 'forum', nav: [{ path: '', labelKey: 'nav.forum' }] },
];

describe('child profile navigation (#113)', () => {
  it('lists only opted-in plugins, with Core keys for built-in ones', () => {
    expect(childNavItems(plugins)).toEqual([
      { href: '/p/journal', messageKey: 'nav.journal' },
      { href: '/p/quiz/play', messageKey: 'plugin.quiz.nav.play' },
    ]);
    expect(childStartPath(plugins)).toBe('/p/journal');
    expect(childStartPath([plugins[2]])).toBe(PICKER_PATH);
  });

  it('allows the picker and opted-in plugin pages only', () => {
    for (const path of [PICKER_PATH, '/p/journal', '/p/journal/2026-12-01', '/p/quiz/play']) expect(isChildPath(path, plugins), path).toBe(true);
    for (const path of ['/dashboard', '/members', '/messages', '/settings', '/family', '/p/forum', '/p/journalx', '/admin/users']) {
      expect(isChildPath(path, plugins), path).toBe(false);
    }
  });

  it('uses the avatar keys the API accepts', () => {
    expect(PROFILE_AVATARS).toEqual(['fox', 'owl', 'bear', 'cat', 'frog', 'panda', 'lion', 'rabbit']);
    expect(avatarKeyOf(avatarUrlFor('owl'))).toBe('owl');
    expect(avatarKeyOf('/uploads/x.png')).toBeUndefined();
  });
});
