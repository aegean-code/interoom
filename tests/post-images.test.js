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

test('image endpoint authorizes each request before using the Storage service credential', async t => {
  const { default: handler } = await import('../api/post-images.js');
  const id = '87000000-0000-4000-8000-000000000091';
  const env = {
    VITE_SUPABASE_URL: 'https://test.example', VITE_SUPABASE_PUBLISHABLE_KEY: 'test-publishable',
    SUPABASE_SECRET_KEY: 'test-server-secret',
  };
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => Object.entries(old).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }));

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
