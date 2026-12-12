const assert = require('node:assert/strict');
const { launch, setup, base } = require('./fixture.cjs');
(async () => {
  const b = await launch();
  try {
    const guest = await setup(b, 320, { guest: true });
    await guest.goto(base);
    await guest.locator('.signin-state button').click();
    await guest.locator('.auth-email-choice').click();
    await guest.locator('input[type=password]').waitFor();
    await guest.getByText('Forgot password?').click();
    await guest.getByText(/Enter the email you used/).waitFor();
    await guest.keyboard.press('Escape');
    await guest.locator('.globe-visual-link').click();
    await guest.getByText('Meet students around the world').waitFor();
    assert.ok(!guest.requests.includes('social_globe_countries'));
    assert.deepEqual(guest.errors, []);
    console.log('guest auth options, password reset form and Globe privacy passed');
    const p = await setup(b, 1366, {
      overrides: {
        is_community_admin: true,
        admin_analytics: { totals: {}, activity: {}, retention: {}, countries: [], rooms: [], days: [] },
      },
    });
    await p.goto(base);
    await p.locator('.notification-toggle').click();
    await p.waitForSelector('.notification-empty');
    await p.keyboard.press('Escape');
    await p.locator('.topbar-actions .account').click();
    await p.waitForSelector('.auth-form');
    await p.keyboard.press('Escape');
    await p.goto(base + '?view=admin');
    await p.getByRole('button', { name: 'Institution locations' }).click();
    await p.waitForSelector('#campus-admin-search');
    await p.getByRole('button', { name: 'Analytics', exact: true }).click();
    await p.waitForSelector('.analytics-results');
    assert.deepEqual(p.errors, []);
    console.log('notification menu, profile editor and lazy admin views passed');
  } finally {
    await b.close();
  }
})();
