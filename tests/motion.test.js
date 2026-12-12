import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { milliseconds, motionAllowed } from '../src/motion.js';

test('motion stops for either preference and while the document is hidden', t => {
  const media = { matches: false };
  globalThis.window = { matchMedia: () => media };
  globalThis.document = { hidden: false, documentElement: { dataset: { motion: 'system' } } };
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  for (const hidden of [false, true]) for (const system of [false, true]) for (const app of [false, true]) {
    document.hidden = hidden;
    media.matches = system;
    document.documentElement.dataset.motion = app ? 'reduce' : 'system';
    assert.equal(motionAllowed(), !hidden && !system && !app);
  }
});

test('the initial preference is applied before mounting and changes notify the globe', async () => {
  const window = new EventTarget();
  const root = { dataset: {}, toggleAttribute(name, state) { this[name] = state; } };
  const document = Object.assign(new EventTarget(), {
    cookie: 'interoom_motion=reduce', documentElement: root, querySelector: () => null,
  });
  const preferences = await readFile(new URL('../public/preferences.js', import.meta.url), 'utf8');
  vm.runInNewContext(preferences, { window, document, Event, location: {}, matchMedia: () => new EventTarget() });
  assert.equal(root.dataset.motion, 'reduce');
  let next;
  window.addEventListener('interoom-motion-change', () => { next = root.dataset.motion; });
  window.interoomPreferences.setReducedMotion(false);
  assert.equal(next, 'system');
  assert.match(document.cookie, /interoom_motion=system/);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(root['data-page-hidden'], true);
});

test('Globe duration survives the optimized CSS build', () => {
  assert.equal(milliseconds(' 760ms ', 1), 760);
  assert.equal(milliseconds(' .76s', 1), 760);
  assert.equal(milliseconds('0s', 760), 0);
  assert.equal(milliseconds('', 760), 760);
});
