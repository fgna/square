import { test, expect } from './authenticated.fixture';

// Only the disposable, explicitly restricted Square installation may run this.
test.skip(process.env.SQUARE_TEST_RESTRICTED_MESSAGES !== '1', 'Requires isolated approved-contacts configuration');

test('administrator approval enables messaging and a block prevents further sends', async ({ authenticatedPage: page, request }) => {
  test.setTimeout(120000);
  const api = new URL(process.env.SQUARE_E2E_API_URL!);
  const web = new URL(process.env.SQUARE_TEST_URL!);
  for (const origin of [api, web]) expect(['127.0.0.1', 'localhost', '[::1]']).toContain(origin.hostname);
  expect(process.env.SQUARE_E2E_DISPOSABLE).toBe('1');
  expect(process.env.SQUARE_E2E_ADMIN_TOKEN).toBeTruthy();
  const url = (path: string) => new URL('/api/' + path, api).href;
  const admin = { Authorization: 'Bearer ' + process.env.SQUARE_E2E_ADMIN_TOKEN };
  const adminProfile = await request.get(url('users/me'), { headers: admin });
  expect(adminProfile.ok()).toBe(true);
  const { id: adminId, name: adminName } = await adminProfile.json();
  const login = await request.post(url('auth/login'), {
    data: { email: process.env.SQUARE_TEST_EMAIL, password: process.env.SQUARE_TEST_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const session = await login.json();
  const member = { Authorization: 'Bearer ' + session.accessToken };
  const contact = url('messages/contacts/' + session.user.id + '/' + adminId);
  const create = url('messages/conversations/' + adminId);
  const permission = { approved: true, blocked: false };

  expect((await request.put(contact, { headers: member, data: permission })).status()).toBe(403);
  expect((await request.post(create, { headers: member })).status()).toBe(403);

  const openComposer = async () => {
    await page.goto(new URL('/messages', web).href);
    const loaded = page.waitForResponse(r => r.url() === url('messages/contacts') && r.ok());
    loaded.catch(() => undefined);
    await page.getByRole('button', { name: /^(New message|Neue Nachricht)$/i }).first().click();
    expect((await loaded).ok()).toBe(true);
    await expect(page.getByPlaceholder(/Search members|Mitglieder suchen/i)).toBeVisible();
  };
  await openComposer();
  await expect(page.getByText(/No other members yet|Noch keine anderen Mitglieder/i)).toBeVisible();
  await expect(page.getByRole('button', { name: adminName, exact: false })).toHaveCount(0);

  expect((await request.put(contact, { headers: admin, data: permission })).ok()).toBe(true);
  await openComposer();
  const candidate = page.getByRole('button', { name: adminName, exact: false });
  await expect(candidate).toBeVisible();
  const created = page.waitForResponse(r => r.url() === create && r.request().method() === 'POST' && r.ok());
  await candidate.click();
  const { id: conversationId } = await (await created).json();
  const send = url('messages/conversations/' + conversationId + '/messages');
  const message = 'Synthetic approved contact message';
  const input = page.getByPlaceholder(/Type a message|Schreib eine Nachricht/i);
  await expect(input).toBeVisible();
  await input.fill(message);
  const sent = page.waitForResponse(r => r.url() === send && r.request().method() === 'POST' && r.ok());
  await input.press('Enter');
  expect((await sent).ok()).toBe(true);
  // The sidebar also previews the message in a paragraph; assert the thread bubble.
  await expect(page.getByText(message, { exact: true }).and(page.locator('div'))).toBeVisible();

  expect((await request.put(contact, { headers: admin, data: { approved: true, blocked: true } })).ok()).toBe(true);
  expect((await request.post(send, { headers: member, data: { content: 'Must not be sent' } })).status()).toBe(403);
  expect((await request.post(create, { headers: member })).status()).toBe(403);
  await openComposer();
  await expect(page.getByText(/No other members yet|Noch keine anderen Mitglieder/i)).toBeVisible();
});
