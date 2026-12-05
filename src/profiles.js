export async function loadOwnProfile(client, id) {
  const [profile, school] = await Promise.all([
    client.from('profiles').select('name,avatar_path,country,username,ambassadors(school),student_verifications(user_id)').eq('id', id).maybeSingle(),
    client.rpc('own_profile_school'),
  ]);
  if (profile.error) throw profile.error;
  if (school.error) throw school.error;
  return profile.data ? { ...profile.data, school: school.data ?? '' } : null;
}
