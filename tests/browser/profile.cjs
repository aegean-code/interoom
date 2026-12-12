const assert = require('node:assert/strict');
const { launch, setup, base, data, id } = require('./fixture.cjs');
(async () => {
  let b = await launch();
  try {
    for (const width of [1366, 390, 320]) {
      const overrides = {
        member_mini_profile: { ...data.member_mini_profile },
        campus_directory: [
          {
            joined: true,
            approved: true,
            room_id: 'campus-' + id(4),
            institution_id: id(4),
            name: 'School community',
            city: 'Vienna',
            country_code: 'AT',
          },
        ],
        campus_members: [data.member_mini_profile],
        study_group_directory: [
          {
            id: id(5),
            room_id: 'campus-study-' + id(5),
            name: 'Biology study group',
            tags: ['Biology'],
            membership: 'joined',
            can_discuss: true,
            description: 'Class notes',
          },
        ],
        dm_inbox: {
          items: [{ peer_id: id(2), name: 'Lina Costa', id: id(8), can_message: true }],
          unread_count: 0,
          total: 1,
        },
      };
      const p = await setup(b, width, { overrides, dark: width === 320 });
      for (const [path, selector] of [
        ['', '.author-avatar-button'],
        ['?view=members', '.member-name-button'],
        ['?view=campus&institution=' + id(4), '.campus-member .member-name-button'],
        ['?view=study-groups&group=' + id(5), '.author-name-button'],
        ['?view=messages&conversation=' + id(8), '.dm-thread-heading .member-avatar-button'],
      ]) {
        await p.goto(base + path);
        if (path.startsWith('?view=campus'))
          await p.locator('.campus-tabs button', { hasText: 'Members' }).click();
        const btn = p.locator(selector).first();
        await btn.focus();
        await btn.press('Enter');
        await p.waitForSelector('.member-mini-posts');
        assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
        assert.equal(await p.locator('.member-dialog .member-badge').count(), 2);
        assert.equal(
          await p.locator('.member-dialog').evaluate((el) => el.contains(document.activeElement)),
          true,
        );
        if (selector === '.member-name-button') {
          overrides.member_mini_profile.relationship = 'outgoing';

          await p.locator('.member-dialog .primary').click();
          await p.waitForSelector('.member-mini .member-pending');
        }
        await p.keyboard.press('Escape');
        await p.waitForSelector('dialog[open]', { state: 'detached' });
        assert.equal(await btn.evaluate((el) => el === document.activeElement), true);
        console.log(width, selector, 'passed');
      }
      overrides.member_mini_profile = {
        ...data.member_mini_profile,
        bio: null,
        interests: null,
        allow_requests: false,
        can_message: false,
      };
      await p.goto(base);
      await p.locator('.author-name-button').first().click();
      await p.waitForSelector('.member-mini-posts');
      assert.equal(
        await p.locator('.member-mini-actions button,.member-mini-bio,.member-mini-interests').count(),
        0,
      );
      overrides.member_mini_profile = null;
      await p.evaluate(() => window.dispatchEvent(new Event('focus')));
      await p.waitForSelector('.member-mini-status[role="alert"]');
      assert.equal(await p.locator('.member-mini').count(), 0);
      assert.deepEqual(p.errors, []);
      await p.close();
    }
  } finally {
    await b.close();
  }
})();
