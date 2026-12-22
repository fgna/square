import { test, expect } from './authenticated.fixture';

// Square #113: a scoped synthetic guardian hands a browser to two child
// profiles and takes it back with the account password. Runs only with
// SQUARE_TEST_CHILD_PROFILE_TESTS=1 on an instance with managed-profiles.
test.use({ syntheticAccountScope: 'family-guardian', childProfiles: ['Testkind A', 'Testkind B'] });

test('children pick their profile on a family device and the guardian unlocks it again', async ({ guardianPage: page, family }) => {
  await family.start();
  for (const name of family.names) {
    await family.pick(name);
    expect(new URL(page.url()).pathname).not.toBe('/family');
    // A child never reaches the guardian's family settings.
    await page.goto(new URL('/family', page.url()).href);
    await expect.poll(() => new URL(page.url()).pathname).not.toBe('/family');
    await page.goto(new URL('/profiles', page.url()).href);
    await expect(page.locator('main li button', { hasText: name })).toBeVisible();
  }
  await family.unlock();
  await expect(page.locator('#family-profile-name')).toBeVisible();
});

// The journal is the neutral activity of a child profile: it is part of every Square instance.
test('each child keeps its own entry after switching, a reload and the parent unlock', async ({ guardianPage: page, family }) => {
  const [first, second] = family.names;
  const run = Date.now().toString(36);
  const thoughts = page.locator('main textarea').last();
  const openJournal = async () => {
    await page.goto(new URL('/p/journal', page.url()).href);
    await expect(thoughts).toBeVisible();
  };
  const write = async (text: string) => {
    await expect(async () => {
      await thoughts.fill(text);
      const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.startsWith('/api/p/journal/'), { timeout: 5000 });
      saved.catch(() => undefined);
      await page.locator('main button', { hasText: /^(Speichern|Save)$/ }).click({ timeout: 5000 });
      expect((await saved).ok()).toBe(true);
    }).toPass({ timeout: 30000 });
  };
  await family.start();
  await family.pick(first);
  await openJournal();
  await write(`${run} first`);
  await page.goto(new URL('/profiles', page.url()).href);
  await family.pick(second);
  await openJournal();
  await expect(page.locator('main')).not.toContainText(`${run} first`);
  await expect(thoughts).not.toHaveValue(new RegExp(run));
  await write(`${run} second`);
  await page.reload();
  await expect(thoughts).toHaveValue(`${run} second`);
  await page.goto(new URL('/profiles', page.url()).href);
  await family.pick(first);
  await openJournal();
  await expect(thoughts).toHaveValue(`${run} first`);
  await family.unlock();
  await openJournal();
  await expect(thoughts).not.toHaveValue(new RegExp(run));
});
