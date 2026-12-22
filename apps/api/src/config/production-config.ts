const PLACEHOLDERS = ['change-me', 'changeme', 'your-secret', 'your-jwt', 'example', 'placeholder', 'todo', 'insert-', 'replace-', 'put-your'];

/** Why this configuration must not start. The texts name settings, never their values. */
export function configProblems(env: Record<string, string | undefined>): string[] {
  const missing = ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'DATABASE_URL'].filter((key) => !env[key]);
  if (missing.length) return [`Missing required environment variables: ${missing.join(', ')}`];
  if (env.NODE_ENV !== 'production') return [];

  const problems: string[] = [];
  for (const key of ['JWT_SECRET', 'JWT_REFRESH_SECRET']) {
    const value = env[key] ?? '';
    if (PLACEHOLDERS.some((p) => value.toLowerCase().includes(p))) {
      problems.push(`${key} looks like a placeholder value. Generate a real secret with: openssl rand -hex 32`);
    } else if (value.length < 32) {
      problems.push(`${key} is too short (${value.length} chars). Minimum 32 characters required.`);
    }
  }
  // With one shared secret a week-long refresh token would also pass as an access token.
  if (env.JWT_SECRET === env.JWT_REFRESH_SECRET) problems.push('JWT_SECRET and JWT_REFRESH_SECRET must be different');
  const origins = (env.CORS_ORIGINS ?? '').split(',').map((origin) => origin.trim());
  if (origins.every((origin) => !origin) || origins.includes('*')) {
    problems.push('CORS_ORIGINS must be set to specific origins in production. Wildcard (*) is not allowed.');
  }
  if (env.THROTTLE_DISABLE === 'true') problems.push('THROTTLE_DISABLE is for isolated tests only and turns off every request limit');
  return problems;
}
