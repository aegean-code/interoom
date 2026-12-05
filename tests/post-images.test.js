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
