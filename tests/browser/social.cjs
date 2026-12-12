const assert = require('node:assert/strict');
const { launch, setup, base, data, id } = require('./fixture.cjs');
(async () => {
  let b = await launch();
  try {
    const width = 390;
    const post = { ...data.post_feed_with_badges[0], post_images: [{ id: id(10), position: 1 }] };
    const dm = { id: id(9), sender_id: id(1), body: 'That works!', created_at: post.created_at, sequence: 1 };
    const overrides = {
      post_feed_with_badges: [post],
      save_reply: id(12),
      publish_post: post,
      dm_inbox: {
        items: [{ peer_id: id(2), name: 'Lina Costa', id: id(8), can_message: true }],
        unread_count: 0,
        total: 1,
      },
      dm_send_message: dm,
    };
    const p = await setup(b, width, { overrides });
    await p.route(base + 'api/post-images**', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ path: __dirname + '/../../public/favicon-96.png', contentType: 'image/png' })
        : route.fulfill({ json: { id: id(10) } }),
    );
    await p.addInitScript(() => {
      window.animations = [];
      document.addEventListener('animationstart', (e) => animations.push(e.animationName));
    });
    await p.goto(base);
    await p.locator('.post-image-button').click();
    await p.waitForSelector('.post-image-dialog[open]');
    await p.keyboard.press('Escape');
    await p.getByLabel(/^Like post/).click();
    await p.waitForFunction(() => animations.includes('heart-press'));
    await p.getByLabel('Save post', { exact: true }).click();
    await p.waitForSelector('.action-confirmation:not(:empty)');
    const toggle = p.locator('.post-actions button[aria-expanded]').first();
    await toggle.click();
    await p.waitForSelector('.replies .short-entry');
    await p.getByLabel('Write a reply').fill('Test reply');
    await p.getByText('Send reply', { exact: true }).click();
    await p.getByText('Reply sent', { exact: true }).waitFor();
    await toggle.click();
    await p.waitForSelector('.replies', { state: 'detached' });
    console.log('like, save, attachment viewer, reply, collapse passed');
    await p.getByText('New post', { exact: true }).click();
    await p.locator('.post-compose textarea').fill('Test question');
    await p.locator('dialog input[type=file]').setInputFiles(__dirname + '/../../public/favicon-96.png');
    await p.waitForSelector('.post-image-preview img');
    await p.getByText('Publish post', { exact: true }).click();
    await p.waitForSelector('.post[data-published]');
    await p.getByText('Post published', { exact: true }).waitFor();
    console.log('image prep, publish, entrance passed');
    await p.goto(base + '?view=messages&conversation=' + id(8));
    await p.getByLabel('Write a private message').fill(dm.body);
    await p.getByLabel('Send private message').click();
    await p.waitForSelector('.dm-message[data-sent]');
    assert.equal(await p.locator('.dm-compose textarea').inputValue(), '');
    console.log('send acknowledgment passed');
    assert.deepEqual(p.errors, []);
  } finally {
    await b.close();
  }
})();
