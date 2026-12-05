import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { loadOwnProfile } from '../src/profiles.js';

function client(profile, school, failedPath = null) {
  return createClient('https://test.example', 'public-test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async input => {
      const url = new URL(input);
      if (url.pathname === failedPath) return Response.json({ code: '42501', message: 'Permission denied' }, { status: 403 });
      if (url.pathname === '/rest/v1/profiles') {
        assert.equal(url.searchParams.get('id'), 'eq.owner');
        assert.equal(url.searchParams.get('select'), 'name,avatar_path,country,username,ambassadors(school),student_verifications(user_id)');
        return Response.json(profile ? [profile] : []);
      }
      assert.equal(url.pathname, '/rest/v1/rpc/own_profile_school');
      return Response.json(school);
    } },
  });
}

test('owner profile retains resolved identity, photo, badges and private school', async () => {
  const profile = { name: 'Owner', username: 'owner', country: 'Kyrgyzstan', avatar_path: 'owner/photo.jpg', ambassadors: null, student_verifications: [{ user_id: 'owner' }] };
  assert.deepEqual(await loadOwnProfile(client(profile, 'Example School'), 'owner'), { ...profile, school: 'Example School' });
  assert.deepEqual(await loadOwnProfile(client(profile, null), 'owner'), { ...profile, school: '' });
});

test('missing owner profile stays null for onboarding', async () => {
  assert.equal(await loadOwnProfile(client(null, null), 'owner'), null);
});

for (const path of ['/rest/v1/profiles', '/rest/v1/rpc/own_profile_school']) {
  test(`owner lookup propagates ${path} failures`, async () => {
    await assert.rejects(loadOwnProfile(client({ name: 'Owner' }, 'Example School', path), 'owner'), error => error.code === '42501');
  });
}
