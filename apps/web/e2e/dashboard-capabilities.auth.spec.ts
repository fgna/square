import { test, expect } from './authenticated.fixture';

// Explicit opt-in: this test requires an isolated minimal-capability instance.
test.skip(process.env.SQUARE_TEST_MINIMAL_CAPABILITIES !== '1', 'Requires isolated minimal capability configuration');
test('minimal dashboard hides disabled features and redirects direct page requests', async ({ authenticatedPage: page }) => {
  test.setTimeout(120000);
  const origin = new URL(process.env.SQUARE_TEST_URL!);
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(origin.hostname);
  const disabled = ['/feed', '/questions', '/bookmarks', '/messages', '/events',
    '/event-proposals', '/recordings', '/testimonials', '/journal', '/p/journal', '/assessment'];
  const forbiddenRequests: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/(?:posts|events|event-proposals|calendar|messages|testimonials|assessments|p\/journal)(?:\/|$)/.test(path)) {
      forbiddenRequests.push(path);
    }
  });
  const coursesLoaded = page.waitForResponse(response =>
    /\/api\/courses(?:\?|$)/.test(response.url()) && response.request().method() === 'GET' && response.ok());
  await page.goto(new URL('/dashboard', origin).href);
  expect((await coursesLoaded).ok()).toBe(true);
  await expect(page.locator('main a[href="/courses"]')).toBeVisible();
  await expect(page.locator('main a[href="/members"]')).toBeVisible();
  for (const path of disabled) {
    await expect(page.locator('a[href="' + path + '"]')).toHaveCount(0);
  }
  expect(forbiddenRequests).toEqual([]);
  // Use the real session's request context; do not follow redirects or accept a missing page.
  for (const path of disabled) {
    const response = await page.request.get(new URL(path, origin).href, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    const location = response.headers().location;
    expect(location, path).toBeTruthy();
    expect(new URL(location!, origin).origin).toBe(origin.origin);
    expect(new URL(location!, origin).pathname).toBe(process.env.SQUARE_TEST_EXPECTED_HOME || '/dashboard');
    await response.dispose();
  }
});

test('minimal instance rejects disabled admin and member endpoints over HTTP', async ({ request }) => {
  const api = new URL(process.env.SQUARE_E2E_API_URL!);
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(api.hostname);
  expect(process.env.SQUARE_E2E_ADMIN_TOKEN).toBeTruthy();
  const admin = { Authorization: 'Bearer ' + process.env.SQUARE_E2E_ADMIN_TOKEN };
  const auth = await request.post(new URL('/api/auth/login', api).href, {
    data: { email: process.env.SQUARE_TEST_EMAIL, password: process.env.SQUARE_TEST_PASSWORD },
  });
  expect(auth.ok()).toBe(true);
  const member = { Authorization: 'Bearer ' + (await auth.json()).accessToken };
  for (const path of ['/api/posts', '/api/messages/conversations', '/api/events', '/api/gamification/wallet']) {
    // All real capability endpoints must reject the authenticated member.
    expect((await request.get(new URL(path, api).href, { headers: member })).status(), path).toBe(404);
  }
  for (const path of ['/api/admin/reports/posts', '/api/admin/reports/events']) {
    expect((await request.get(new URL(path, api).href, { headers: admin })).status(), path).toBe(404);
  }
  for (const path of ['/api/admin/reports/members', '/api/admin/reports/course-progress']) {
    expect((await request.get(new URL(path, api).href, { headers: admin })).status(), path).toBe(200);
  }
  for (const path of ['/api/users/me/calendar-invites', '/api/users/me/event-reminders', '/api/users/me/announcement-emails']) {
    expect((await request.patch(new URL(path, api).href, { headers: member, data: {} })).status(), path).toBe(404);
  }
});
