import { describe, it, expect } from 'vitest';
import { getThemeByName, resolveCommunityTheme, contrastForeground, onPrimary } from './themes';

describe('community theme overrides', () => {
  it('preserves built-in theme defaults without overrides', () => {
    const original = getThemeByName('corporate-light');
    expect(resolveCommunityTheme(original)).toEqual(original);
  });
  it('changes only selected colors and retains visual effects', () => {
    const base = getThemeByName('executive-glass');
    const custom = resolveCommunityTheme(base, { primary: '#123456', accent: '#abcdef' });
    expect(custom.colors.primary).toBe('#123456');
    expect(custom.colors.secondary).toBe(base.colors.secondary);
    expect(custom.effects).toEqual(base.effects);
    expect(base.colors.primary).not.toBe('#123456');
  });
  it('preserves the dedicated high contrast palette', () => {
    const base = getThemeByName('high-contrast');
    expect(resolveCommunityTheme(base, { primary: '#aa00aa' })).toBe(base);
  });
  it('derives readable foregrounds from bright and dark brand colors', () => {
    expect(contrastForeground('#ffffff')).toBe('#000000');
    expect(contrastForeground('#000000')).toBe('#ffffff');
    expect(contrastForeground('#ffff00')).toBe('#000000');
  });
  it('keeps each built-in theme\'s text on primary fills, and fixes it when a community primary would hide it', () => {
    for (const name of ['executive-glass', 'corporate-light', 'high-contrast']) {
      const theme = getThemeByName(name);
      expect(onPrimary(theme)).toBe(theme.colors.background);
    }
    // The review's example: a primary equal to executive-glass's background made button labels invisible.
    const dark = resolveCommunityTheme(getThemeByName('executive-glass'), { primary: '#090d16' });
    expect(onPrimary(dark)).toBe('#ffffff');
    const pale = resolveCommunityTheme(getThemeByName('corporate-light'), { primary: '#eef2ff' });
    expect(onPrimary(pale)).toBe('#000000');
  });
  it('does not accept malformed color strings', () => {
    const base = getThemeByName('high-contrast');
    expect(resolveCommunityTheme(base, { primary: 'url(javascript:alert(1))' }).colors.primary).toBe(base.colors.primary);
  });
});
