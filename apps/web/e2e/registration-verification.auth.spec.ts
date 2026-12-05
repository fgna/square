import { test, expect } from '@playwright/test';

// Square #152. Runs in the isolated Square Playwright stack (SQUARE_TEST_URL).
// API answers are mocked so the instance's sign-up settings stay untouched.
function origin(): string {
  const raw = process.env.SQUARE_TEST_URL?.trim();
  if (!raw) throw new Error('Missing SQUARE_TEST_URL: configure the isolated test instance');
  return new URL(raw).origin;
}

test('verified sign-up shows the check-your-email state and stays signed out', async ({ page }) => {
  await page.route('**/api/platform/branding', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ platformName: 'Synthetic', allowSignups: true }) }));
  await page.route('**/api/auth/register', route => route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ verificationRequired: true, message: 'Check your email to finish creating your account.' }) }));
  await page.goto(origin() + '/register');
  await page.locator('#name').fill('Synthetic Parent');
  await page.locator('#email').fill('synthetic-parent@example.invalid');
  await page.locator('#password').fill('Secret-pass-123');
  await page.locator('#confirmPassword').fill('Secret-pass-123');
  await page.getByRole('button', { name: /create account|konto erstellen|registrieren/i }).click();
  await expect(page.getByRole('status')).toContainText(/sent you an email|e-mail geschickt/i);
  await expect(page).toHaveURL(/\/register$/);
});

test('verification link needs a click and rejects an expired token', async ({ page }) => {
  const token = 'c'.repeat(64);
  let calls = 0;
  await page.route('**/api/auth/register/verify', async route => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({ token });
    await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Invalid or expired verification link' }) });
  });
  await page.goto(origin() + '/verify-email?token=' + token);
  await expect(page.getByRole('button', { name: /create account|konto anlegen/i })).toBeVisible();
  expect(calls).toBe(0);
  await page.getByRole('button', { name: /create account|konto anlegen/i }).click();
  await expect(page.locator('p[role="alert"]')).toContainText(/invalid or has expired|ungültig oder abgelaufen/i);
  expect(calls).toBe(1);
});
