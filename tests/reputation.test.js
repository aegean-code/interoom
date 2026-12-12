import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reputationChange, reputationTier, reputationTotals } from '../src/reputation.js';

test('reputation tiers have clear, stable thresholds', () => {
  for (const [score, expected] of [[0,'Bronze'],[9,'Bronze'],[10,'Silver'],[39,'Silver'],[40,'Gold'],[99,'Gold'],[100,'Platinum']]) {
    assert.equal(reputationTier(score), expected);
  }
});

test('invalid scores cannot create negative or invented reputation', () => {
  assert.deepEqual(reputationTotals({ posts:-3, replies:null, reputation:'oops' }), {posts:0,replies:0,reputation:0});
  assert.equal(reputationTier(-100),'Bronze');
});

test('database reputation is read-only, excludes private rooms and self-likes', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20261212131500_member_reputation.sql', import.meta.url),'utf8');
  assert.match(migration,/dm_require_member\(\)/);
  assert.match(migration,/profile_visible_to_member\(p\.id\)/);
  assert.match(migration,/reaction\.author_id <> p\.id/);
  assert.match(migration,/not starts_with\(post\.room_id, 'campus-'\)/);
  assert.doesNotMatch(migration,/\bcreate\s+trigger\b/i);
});

test('achievements ignore historical scores, repeated refreshes and restored tiers', () => {
  let previous, best;
  for (const [score, changed, promoted] of [
    [38, false, false], [38, false, false], [40, true, true], [42, true, false],
    [36, true, false], [40, true, false], [100, true, true], [100, false, false],
  ]) {
    const result = reputationChange(previous, best, score);
    assert.equal(result.promoted, promoted);
    assert.equal(result.changed, changed);
    previous = score;
    best = result.best;
  }
});
