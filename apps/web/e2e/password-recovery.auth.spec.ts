import { test, expect } from '@playwright/test';

// Square #88. Runs in the isolated Square Playwright stack (SQUARE_TEST_URL).
// The request step reaches the real API: an unknown address must get the same
// generic confirmation as a known one. Reset outcomes are mocked so no real
// token is needed.
function origin(): string {
  const raw = process.env.SQUARE_TEST_URL?.trim();
  if (!raw) throw new Error('Missing SQUARE_TEST_URL: configure the isolated test instance');
  return new URL(raw).origin;
}

test('login offers recovery and unknown accounts receive the generic confirmation', async ({ page }) => {
  let requested: unknown;
  page.on('request', request => {
    if (request.url().endsWith('/api/auth/password-reset/request')) requested = request.postDataJSON();
  });
  await page.goto(origin() + '/login');
  await page.getByRole('link', { name: /forgot password|passwort vergessen/i }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await page.getByLabel(/email|e-mail/i).fill('unknown-recovery@example.invalid');
  await page.getByRole('button', { name: /send reset link|reset-link senden/i }).click();
  await expect(page.getByRole('status')).toContainText(/eligible account|berechtigtes konto/i);
  expect(requested).toEqual({ email: 'unknown-recovery@example.invalid' });
});

test('reset rejects an expired token without echoing it', async ({ page }) => {
  const token = 'a'.repeat(64);
  await page.route('**/api/auth/password-reset/confirm', async route => {
    expect(route.request().postDataJSON()).toEqual({ token, password: 'New-password-123' });
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Invalid or expired reset link' }) });
  });
  await page.goto(origin() + '/reset-password?token=' + token);
  await page.getByLabel(/new password|neues passwort/i).fill('New-password-123');
  await page.getByRole('button', { name: /change password|passwort ändern/i }).click();
  const resetError = page.locator('p[role="alert"]');
  await expect(resetError).toContainText(/invalid or has expired|ungültig oder abgelaufen/i);
  await expect(resetError).not.toContainText(token);
});

test('successful reset clears the token from the address and returns to sign in', async ({ page }) => {
  const token = 'b'.repeat(64);
  await page.route('**/api/auth/password-reset/confirm', async route => {
    expect(route.request().postDataJSON()).toEqual({ token, password: 'New-password-123' });
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"message":"Password updated"}' });
  });
  await page.goto(origin() + '/reset-password?token=' + token);
  await page.getByLabel(/new password|neues passwort/i).fill('New-password-123');
  await page.getByRole('button', { name: /change password|passwort ändern/i }).click();
  await expect(page.getByRole('status')).toContainText(/password changed|passwort geändert/i);
  await expect(page).toHaveURL(/\/reset-password$/);
  await page.getByRole('link', { name: /back to sign in|zur anmeldung/i }).click();
  await expect(page).toHaveURL(/\/login$/);
});
