import { describe, expect, it } from 'vitest';
import { configProblems } from './production-config';

const valid = {
  NODE_ENV: 'production', DATABASE_URL: 'postgresql://db/square', CORS_ORIGINS: 'https://square.test',
  JWT_SECRET: 'a1'.repeat(16), JWT_REFRESH_SECRET: 'b2'.repeat(16),
};

describe('production configuration (#154)', () => {
  it('accepts a complete configuration', () => expect(configProblems(valid)).toEqual([]));

  it.each([
    ['a missing secret', { JWT_SECRET: undefined }, /Missing.*JWT_SECRET/],
    ['a placeholder', { JWT_SECRET: 'change-me-change-me-change-me-change-me' }, /placeholder/],
    ['a short secret', { JWT_REFRESH_SECRET: 'Kq7w' }, /too short/],
    ['one secret for both tokens', { JWT_REFRESH_SECRET: valid.JWT_SECRET }, /must be different/],
    ['no origin', { CORS_ORIGINS: ' ' }, /CORS_ORIGINS/],
    ['any origin', { CORS_ORIGINS: 'https://square.test, *' }, /CORS_ORIGINS/],
    ['switched-off limits', { THROTTLE_DISABLE: 'true' }, /THROTTLE_DISABLE/],
  ])('refuses %s without printing it', (_name, change, reason) => {
    const problems = configProblems({ ...valid, ...change });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(reason);
    for (const value of Object.values(change)) if (value && value !== ' ' && value !== 'true') expect(problems[0]).not.toContain(value);
  });

  it('leaves test instances alone', () => {
    expect(configProblems({ ...valid, NODE_ENV: 'development', THROTTLE_DISABLE: 'true', CORS_ORIGINS: undefined })).toEqual([]);
  });
});
