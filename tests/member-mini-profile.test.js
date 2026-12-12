import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { countryFlagUrl } from '../src/country-flags.js';

test('country flags support real ISO country codes and reject arbitrary values', () => {
  assert.equal(countryFlagUrl('AT'), 'https://flagcdn.com/w40/at.png');
  assert.equal(countryFlagUrl('br'), 'https://flagcdn.com/w40/br.png');
  for (const code of [null, '', 'USA', ' A', '../foo', '🇦🇹', 42]) {
    assert.equal(countryFlagUrl(code), null);
  }
});

test('member mini profile only exposes visible, unblocked users and public room posts', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261212153000_member_mini_profile.sql', import.meta.url), 'utf8');
  assert.match(sql, /dm_require_member\(\)/);
  assert.match(sql, /dm_blocked\(target_member\)/);
  assert.match(sql, /profile_visible_to_member\(target_member\)/);
  assert.match(sql, /coalesce\(d\.show_optional_details, true\)/);
  assert.match(sql, /not moderated/);
  assert.match(sql, /room_id in \('general','study-lounge','university-careers','life-abroad','culture-exchange'\)/);
  assert.match(sql, /limit 3/);
  assert.match(sql, /revoke all on function public\.member_mini_profile/);
  assert.match(sql, /grant execute on function public\.member_mini_profile/);
});

test('member popovers are reachable from community authors and members directory', async () => {
  const main = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8');
  const members = await readFile(new URL('../src/members.jsx', import.meta.url), 'utf8');
  assert.match(main, /<MemberMiniProfile memberId=\{memberPreview\}/);
  assert.match(main, /onMember=\{actions\.openMember\}/);
  assert.match(members, /View profile/);
});
