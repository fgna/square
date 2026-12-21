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
