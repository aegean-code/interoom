import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { imageInputLimit, sanitizePostImage } from '../server/post-image.js';

test('post images are resized and re-encoded without source metadata', async () => {
  const source = sharp({ create: { width: 2200, height: 1100, channels: 3, background: '#203a30' } });
  for (const format of ['jpeg', 'png', 'webp']) {
    const input = await source.clone().toFormat(format).withMetadata({ orientation: 6 }).toBuffer();
    const before = await sharp(input).metadata();
    assert.ok(before.exif);
    const output = await sanitizePostImage(input);
    const after = await sharp(output).metadata();
    assert.equal(after.format, 'jpeg');
    assert.equal(Math.max(after.width, after.height), 1600);
    for (const field of ['orientation', 'exif', 'xmp', 'iptc', 'icc']) assert.equal(after[field], undefined);
  }
});
test('post images reject SVG, invalid frames and oversized input regardless of declared MIME type', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
  await assert.rejects(() => sanitizePostImage(svg));
  await assert.rejects(() => sanitizePostImage(Buffer.from([255, 216, 255, 217])));
  await assert.rejects(() => sanitizePostImage(Buffer.alloc(imageInputLimit + 1)));
});

const residentImageId = '87000000-0000-4000-8000-000000000091';
function isolatedImageEnvironment(t) {
  const env = {
    VITE_SUPABASE_URL: 'https://test.example', VITE_SUPABASE_PUBLISHABLE_KEY: 'test-publishable',
    SUPABASE_SECRET_KEY: 'test-server-secret', CRON_SECRET: 'test-cleanup-secret',
  };
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => Object.entries(old).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }));
}

test('image endpoint authorizes each request before using the Storage service credential', async t => {
  const { default: handler } = await import('../api/post-images.js');
  const id = residentImageId;
  isolatedImageEnvironment(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const authorization = new Headers(init.headers).get('authorization');
    calls.push({ path: url.pathname, authorization });
    if (url.pathname === '/rest/v1/post_images') {
      return Response.json(authorization === 'Bearer allowed-viewer' ? [{ id }] : []);
    }
    assert.ok(url.pathname.startsWith('/storage/v1/object/'));
    return new Response(new Uint8Array([255, 216, 255]), { headers: { 'Content-Type': 'image/jpeg' } });
  });

  const resource = `https://interoom.example/api/post-images?id=${id}`;
  assert.equal((await handler.fetch(new Request(resource))).status, 401);
  assert.equal((await handler.fetch(new Request(resource, { headers: { Authorization: 'Bearer another-viewer' } }))).status, 404);
  assert.deepEqual(calls, [{ path: '/rest/v1/post_images', authorization: 'Bearer another-viewer' }]);
  const allowed = await handler.fetch(new Request(resource, { headers: { Authorization: 'Bearer allowed-viewer' } }));
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(calls[1].authorization, 'Bearer allowed-viewer');
  assert.equal(calls[2].authorization, 'Bearer test-server-secret');
});

test('the upload handler validates the actual bytes before marking the stored image ready', async t => {
  const { default: handler } = await import('../api/post-images.js');
  isolatedImageEnvironment(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const endpoint = url.pathname.split('/').at(-1);
    const headers = new Headers(init.headers);
    calls.push(endpoint);
    if (endpoint === 'user') return Response.json({ id: residentImageId, aud: 'authenticated' });
    if (endpoint === 'post_image_eligible') {
      assert.equal(headers.get('Authorization'), 'Bearer viewer-token');
      return Response.json(true);
    }
    if (endpoint === 'post_image_reserve') return Response.json(residentImageId);
    if (endpoint === residentImageId + '.jpg') {
      assert.equal(headers.get('Content-Type'), 'image/jpeg');
      const media = await sharp(init.body).metadata();
      assert.equal(media.format, 'jpeg');
      assert.equal(media.exif, undefined);
      return Response.json({ Key: 'post-images/' + endpoint });
    }
    assert.equal(endpoint, 'post_images');
    assert.equal(init.method, 'PATCH');
    return new Response(null, { status: 204 });
  });
  const post = body => handler.fetch(new Request('https://interoom.example/api/post-images', {
    method: 'POST', headers: { Authorization: 'Bearer viewer-token', 'Content-Type': 'image/png' }, body,
  }));
  assert.equal((await post('<svg/>')).status, 422);
  assert.ok(!calls.includes(residentImageId + '.jpg'));
  calls.length = 0;
  const png = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#fff' } }).png().withMetadata().toBuffer();
  const response = await post(png);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { id: residentImageId });
  assert.deepEqual(calls.slice(-3), ['post_image_reserve', residentImageId + '.jpg', 'post_images']);
});

test('report media is read only for an authorized case and exact captured image', async t => {
  const { default: handler } = await import('../api/post-images.js');
  isolatedImageEnvironment(t);
  const report = '87000000-0000-4000-8000-000000000092';
  const unrelated = '87000000-0000-4000-8000-000000000093';
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const headers = new Headers(init.headers);
    if (url.pathname === '/rest/v1/rpc/reply_report_images') {
      assert.deepEqual(JSON.parse(init.body), { report_id: report });
      return headers.get('authorization') === 'Bearer moderator'
        ? Response.json([{ id: residentImageId, position: 1 }])
        : Response.json({ code: '42501', message: 'Evidence unavailable' }, { status: 403 });
    }
    assert.equal(url.pathname, `/storage/v1/object/post-images/${residentImageId}.jpg`);
    reads++;
    return new Response(new Uint8Array([255, 216, 255]));
  });
  const read = (id, viewer) => handler.fetch(new Request(`https://interoom.example/api/post-images?id=${id}&report=${report}`, {
    headers: viewer ? { Authorization: `Bearer ${viewer}` } : undefined,
  }));
  assert.equal((await read(residentImageId)).status, 401);
  assert.equal((await read(residentImageId, 'reporter')).status, 404);
  assert.equal((await read(unrelated, 'moderator')).status, 404);
  assert.equal(reads, 0);
  assert.equal((await read(residentImageId, 'moderator')).status, 200);
  assert.equal(reads, 1);
});

test('the cleanup route requires its own secret and removes blob contents before clearing metadata', async t => {
  const { default: cleanup } = await import('../api/post-image-cleanup.js');
  isolatedImageEnvironment(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    calls.push(url.pathname);
    if (url.pathname.endsWith('post_image_sweep')) return Response.json([residentImageId]);
    if (url.pathname.startsWith('/storage/v1/object/')) {
      assert.deepEqual(JSON.parse(init.body).prefixes, [residentImageId + '.jpg']);
      return Response.json([]);
    }
    return new Response(null, { status: 204 });
  });
  const run = token => cleanup.fetch(new Request('https://interoom.example/api/post-image-cleanup', { headers: { Authorization: `Bearer ${token}` } }));
  assert.equal((await run('viewer-token')).status, 401);
  assert.deepEqual(calls, []);
  const response = await run('test-cleanup-secret');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { removed: 1 });
  assert.deepEqual(calls, ['/rest/v1/rpc/post_image_sweep','/storage/v1/object/post-images','/rest/v1/post_images']);
});
