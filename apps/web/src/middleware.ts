import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { isPathEnabled } from './lib/capabilities';
import { HOME_PATH, HOME_PLUGIN, WASM } from './plugins/home.generated';
import { LAST_PAGE_COOKIE, START_PAGE_COOKIE, resumeTarget, startPageChoice } from './lib/start-page';

// /auth/callback/ is where Google and LinkedIn return to: the sign-in is only finished there.
// /profiles is the picker on a family device (#113): it has no adult session, only the family cookie.
const PUBLIC_PATHS = ['/', '/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/auth/callback/', '/profiles', '/api/health'];
const AUTH_PATHS = ['/login', '/register'];
const ADMIN_PATHS = ['/admin'];

// Middleware runs on the Edge runtime, where `Buffer` isn't part of the
// guaranteed API surface — use Web Crypto/btoa instead so this doesn't depend
// on a Node.js polyfill being present.
function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

// Nonce-based CSP: each request gets a fresh nonce, so script-src never needs
// 'unsafe-inline'. 'strict-dynamic' lets Next's own nonce-carrying bootstrap
// scripts load their child chunks without listing every host. 'unsafe-eval' is
// dev-only — Next's webpack HMR/fast-refresh relies on eval() for source maps;
// production builds don't need it.
// Uploaded images (avatars, post images) are served by the API, which runs on
// its own origin — locally :3001, in production e.g. https://api.yourdomain.com.
// Without it in img-src the browser blocks every uploaded picture.
function apiOrigin(): string {
  const url = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

// Compiling WebAssembly only; eval and inline scripts stay blocked.
const WASM_SOURCE = "'wasm-unsafe-eval'";

export function buildCspHeader(nonce: string, wasm = WASM): string {
  const api = apiOrigin();
  const scriptSrc = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  if (wasm) scriptSrc.push(WASM_SOURCE);
  if (process.env.NODE_ENV !== 'production') {
    scriptSrc.push("'unsafe-eval'");
  }
  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    // style-src keeps 'unsafe-inline': this app renders React inline `style={{...}}`
    // props pervasively for theme tokens (--theme-text, etc.), which produce actual
    // `style="..."` attributes. Nonces do not apply to style attributes (only
    // <style>/<link> tags), so there is no nonce-based alternative for this pattern.
    "style-src 'self' 'unsafe-inline'",
    // Fonts are part of the repository (src/fonts); nothing is loaded from Google.
    "font-src 'self'",
    `img-src 'self' data: blob: ${api} https://avatars.githubusercontent.com https://images.unsplash.com https://via.placeholder.com`,
    `connect-src 'self' ${api}`,
    // Course lessons embed videos from these hosts only (see the API's
    // courses/video-url.ts, which refuses every other link).
    // plus the API itself, whose view-only PDFs are shown in a frame.
    `frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://www.loom.com ${api}`,
    // View-only audio in lessons is played straight from the API.
    `media-src 'self' ${api}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

// The offline page a plugin ships is static and anonymous: no nonce, so no
// inline script, and it talks to nobody but this site.
export const buildOfflineCsp = (wasm = WASM) => [
  "default-src 'self'",
  `script-src 'self'${wasm ? ` ${WASM_SOURCE}` : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');
const OFFLINE_CSP = buildOfflineCsp();

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const nonce = generateNonce();
  const cspHeader = buildCspHeader(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', cspHeader);

  function next(): NextResponse {
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set('Content-Security-Policy', cspHeader);
    return response;
  }

  // Next.js normalizes relative middleware Location values against the internal
  // listener URL in dev mode. The public app URL is explicitly configured by
  // the isolated HTTPS launcher, so preserve that browser origin instead.
  function redirect(path: string): NextResponse {
    const publicOrigin = process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin;
    const response = NextResponse.redirect(new URL(path, publicOrigin));
    response.headers.set('Content-Security-Policy', cspHeader);
    return response;
  }

  if (pathname.startsWith('/plugin-offline/') || pathname === '/offline-session.js') {
    const response = NextResponse.next();
    response.headers.set('Content-Security-Policy', OFFLINE_CSP);
    return response;
  }

  // Anonymous PWA resources must remain accessible without a session.
  if (pathname === '/sw.js' || pathname === '/offline.html' || pathname === '/offline.css' ||
      pathname === '/manifest.webmanifest' || pathname.startsWith('/pwa-icon/') ||
      pathname.startsWith('/apple-icon')) return next();

  if (pathname.startsWith('/api/')) {
    return next();
  }

  // The instance's start page (a plugin chosen with "home"), unless an operator switched it off.
  const home = isPathEnabled(HOME_PATH) ? HOME_PATH : '/dashboard';

  if (!isPathEnabled(pathname)) return redirect(home);

  const authToken = request.cookies.get('auth-session')?.value;
  const userRole = request.cookies.get('user-role')?.value;

  const isPublicPath = pathname === '/get-app' || PUBLIC_PATHS.some((p) =>
    p === '/' ? pathname === '/' : pathname.startsWith(p),
  );
  const isAuthPath = AUTH_PATHS.some((p) => pathname.startsWith(p));
  const isAdminPath = ADMIN_PATHS.some((p) => pathname.startsWith(p));

  // Opening the app ("/", its start address) may pick up where the member left
  // off on this device; the sign-in pages always lead to the start page.
  if (authToken && pathname === '/') {
    const resume = resumeTarget(request.cookies.get(LAST_PAGE_COOKIE)?.value, {
      choice: startPageChoice(request.cookies.get(START_PAGE_COOKIE)?.value),
      home,
      now: Date.now(),
    });
    return redirect(resume && isPathEnabled(resume.split('?')[0]) ? resume : home);
  }

  // Authenticated users on auth pages → start page
  if (authToken && isAuthPath) {
    return redirect(home);
  }

  // With a start page plugin, the Core's marketing landing page is not shown: sign in instead.
  if (!authToken && pathname === '/' && HOME_PLUGIN && home !== '/dashboard') {
    return redirect('/login');
  }

  // Members who signed in on this browser before go straight to the sign-in
  // form; the landing page is for newcomers.
  if (!authToken && pathname === '/' && request.cookies.get('returning-member')?.value === '1') {
    return redirect('/login');
  }

  if (!authToken && !isPublicPath) {
    return redirect(`/login?from=${encodeURIComponent(pathname)}`);
  }

  // Admin routes require ADMIN role
  if (authToken && isAdminPath && userRole !== 'ADMIN') {
    return redirect(home);
  }

  return next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
