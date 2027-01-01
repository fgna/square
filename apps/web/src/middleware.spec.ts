import { describe, it, expect, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { buildCspHeader, buildOfflineCsp, middleware } from './middleware';

function directive(csp: string, name: string): string[] {
  const found = csp.split('; ').find((d) => d.startsWith(`${name} `));
  return found ? found.split(' ').slice(1) : [];
}

describe('buildCspHeader', () => {
  const original = process.env.NEXT_PUBLIC_API_URL;
  afterEach(() => {
    process.env.NEXT_PUBLIC_API_URL = original;
  });

  it('allows images from the API, which serves every uploaded avatar', () => {
    process.env.NEXT_PUBLIC_API_URL = 'https://api.example.com';

    expect(directive(buildCspHeader('n'), 'img-src')).toContain('https://api.example.com');
  });

  it('lets lessons show view-only PDFs and play audio from the API', () => {
    process.env.NEXT_PUBLIC_API_URL = 'https://api.example.com';

    const csp = buildCspHeader('n');
    expect(directive(csp, 'frame-src')).toContain('https://api.example.com');
    expect(directive(csp, 'media-src')).toContain('https://api.example.com');
  });

  it('uses the origin even when the API URL carries a path', () => {
    process.env.NEXT_PUBLIC_API_URL = 'https://example.com/backend/';

    const csp = buildCspHeader('n');
    expect(directive(csp, 'img-src')).toContain('https://example.com');
    expect(directive(csp, 'connect-src')).toContain('https://example.com');
  });

  it('lets pages compile WebAssembly only when a plugin asks for it, and never opens eval in production', () => {
    expect(buildCspHeader('n')).not.toContain('wasm');
    expect(buildOfflineCsp()).not.toContain('wasm');
    for (const csp of [buildCspHeader('n', true), buildOfflineCsp(true)]) {
      expect(directive(csp, 'script-src')).toContain("'wasm-unsafe-eval'");
      expect(directive(csp, 'script-src')).not.toContain("'unsafe-inline'");
    }
    expect(directive(buildOfflineCsp(true), 'script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });

  it('falls back to the local API when none is configured', () => {
    delete process.env.NEXT_PUBLIC_API_URL;

    expect(directive(buildCspHeader('n'), 'img-src')).toContain('http://localhost:3001');
  });
});


describe('auth redirects behind a TLS reverse proxy', () => {
  it('allows anonymous access to the Android app installation page', () => {
    const response = middleware(new NextRequest('https://community.example.com/get-app'));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  const originalPublicUrl = process.env.NEXT_PUBLIC_APP_URL;
  afterEach(() => {
    if (originalPublicUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalPublicUrl;
  });

  it('keeps unauthenticated redirects on the configured public HTTPS origin', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://192.168.1.121:4443';
    const request = new NextRequest('http://localhost:4300/dashboard', {
      headers: { host: '192.168.1.121:4443', 'x-forwarded-proto': 'https' },
    });
    const response = middleware(request);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://192.168.1.121:4443/login?from=%2Fdashboard');
  });

  it('does not send authenticated users from LAN HTTPS to localhost', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://192.168.1.121:4443';
    const request = new NextRequest('http://localhost:4300/login', {
      headers: { cookie: 'auth-session=1', host: '192.168.1.121:4443', 'x-forwarded-proto': 'https' },
    });
    const response = middleware(request);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://192.168.1.121:4443/dashboard');
  });
});

describe('return from Google or LinkedIn', () => {
  it('opens without a session, because the sign-in is only finished there', () => {
    const at = (path: string) => middleware(new NextRequest(`http://localhost:3000${path}`)).headers.get('location');

    expect(at('/auth/callback/google?code=c&state=s')).toBeNull();
    expect(at('/auth/callback/linkedin?code=c&state=s')).toBeNull();
    expect(at('/settings')).toContain('/login');
  });
});
