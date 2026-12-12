const assert = require('node:assert/strict');
const { launch, setup, base, data, id } = require('./fixture.cjs');
async function checkAtlas(browser, width, mode) {
  const p = await setup(browser, width, {
    ...mode,
    height: width === 320 ? 700 : 840,
    overrides: {
      post_feed_with_badges: Array.from({ length: 5 }, (_, i) => ({
        ...data.post_feed_with_badges[0],
        id: id(20 + i),
      })),
    },
  });
  const reduced = mode.system || mode.reduce;
  const orbit = p.locator('.globe-orbit');
  const globe = p.locator('.student-globe-map');
  const place = (label) => p.locator('.globe-places button', { hasText: label }).first();
  const settled = () => p.waitForSelector('.student-globe-map[data-moving]', { state: 'detached' });
  const fits = async () => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
  await p.goto(base);
  await p.waitForSelector('.post');
  await fits();
  if (reduced) {
    assert.equal(await orbit.evaluate((el) => getComputedStyle(el).animationName), 'none');
    assert.equal(await p.locator('.globe-toggle').isVisible(), false);
  } else {
    const waitForOrbit = (state) =>
      p.waitForFunction(
        (s) => getComputedStyle(document.querySelector('.globe-orbit')).animationPlayState === s,
        state,
      );
    await waitForOrbit('running');
    const target = await p.locator('.globe-visual-link').boundingBox();
    const toggle = await p.locator('.globe-toggle').boundingBox();
    assert.ok(Math.abs(toggle.y - (target.y + target.height)) < 18, 'motion control stays near the globe');
    await p.locator('.globe-toggle').click();
    await waitForOrbit('paused');
    await p.locator('.globe-toggle').click();
    await waitForOrbit('running');
    await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await waitForOrbit('paused');
    await p.evaluate(() => scrollTo(0, 0));
    await waitForOrbit('running');
  }
  await p.locator('.globe-visual-link').click();
  await p.waitForSelector('.globe-places');
  await fits();
  const search = p.locator('.globe-search input');
  await search.fill('Austria');
  assert.equal(await p.locator('.globe-places button').count(), 1);
  await p.getByLabel('Clear location search').click();
  assert.equal(await search.inputValue(), '');
  await place('Austria').click();
  await place('Vienna').waitFor();
  assert.equal(await globe.getAttribute('data-moving'), reduced ? null : 'true');
  assert.equal(await p.locator('.globe-atlas-meta img').getAttribute('src'), '/flags/at.webp');
  if (!reduced) {
    await p.locator('canvas').press('ArrowLeft');
    assert.equal(await globe.getAttribute('data-moving'), null);
    await p.getByLabel('Reset globe').click();
    await settled();
  }
  await place('Vienna').click();
  await place('Danube').waitFor();
  assert.equal(await globe.getAttribute('data-moving'), reduced ? null : 'true');
  await settled();
  await p.locator('canvas').click();
  await p.getByText('Nearby campuses', { exact: true }).waitFor();
  await place('Danube').click();
  await p.waitForSelector('.globe-school-detail');
  await fits();
  assert.equal(await globe.getAttribute('data-moving'), null);
  assert.equal(new URL(p.url()).searchParams.get('school'), id(4));
  await p.locator('.globe-breadcrumbs button', { hasText: 'Vienna' }).click();
  await place('Danube').waitFor();
  await p.locator('.globe-atlas-meta button').click();
  await place('Austria').waitFor();
  assert.equal(new URL(p.url()).searchParams.get('country'), null);
  if (!reduced) {
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await settled();
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    await p.goto(base + '?view=settings&section=accessibility');
    await p.getByRole('checkbox', { name: /Reduce motion/ }).check();
    await p.goto(base);
    await orbit.waitFor();
    assert.equal(await orbit.evaluate((el) => getComputedStyle(el).animationName), 'none');
  }
  assert.deepEqual(p.errors, []);
  await p.close();
  console.log(width, 'homepage, motion and atlas passed');
}
async function checkTiers(browser, reduce) {
  const own = { posts: 1, replies: 2, reputation: 8 };
  const p = await setup(browser, 390, { reduce, overrides: { member_reputation: { [id(1)]: own } } });
  await p.addInitScript(() => {
    window.awards = 0;
    document.addEventListener('animationstart', (event) => {
      if (event.animationName === 'tier-award') window.awards++;
    });
  });
  await p.goto(base + '?view=members&edit=details');
  const score = p.locator('.member-profile-form .reputation-score strong');
  await score.waitFor();
  assert.equal(await p.evaluate(() => window.awards), 0);
  for (const points of [10, 8, 10]) {
    own.reputation = points;
    await p.evaluate(() => window.dispatchEvent(new Event('focus')));
    await score.filter({ hasText: String(points) }).waitFor();
    await p.waitForFunction(() => !document.querySelector('.member-profile-form [data-feedback]'));
    assert.equal(await p.evaluate(() => window.awards), reduce ? 0 : 1);
  }
  assert.deepEqual(p.errors, []);
  await p.close();
  console.log('tier crossing, reduced =', reduce, 'passed');
}
(async () => {
  const b = await launch();
  try {
    await checkAtlas(b, 1366, {});
    await checkAtlas(b, 390, {});
    await checkAtlas(b, 390, { system: true });
    await checkAtlas(b, 320, { reduce: true, dark: true });
    await checkTiers(b, false);
    await checkTiers(b, true);
  } finally {
    await b.close();
  }
})();
