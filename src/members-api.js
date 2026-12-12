export function memberError(error) {
  if (error?.code === '42501') return 'This action is unavailable. The member may have changed their privacy settings, or your profile needs verification.';
  if (error?.code === '22023') return 'This request has changed or a field is invalid. Refresh and try again.';
  if (error?.code === 'P0001') return 'Please wait before sending more requests. You can request the same person again after seven days.';
  return 'Couldn’t complete that request. Check your connection and try again.';
}

export function createMembersApi(client) {
  async function rpc(name, args) {
    if (!client) throw new Error('Members unavailable');
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return data;
  }
  return {
    badges: targets => rpc('member_badges', { targets }),
    reputation: targets => rpc('member_reputation', { targets }),
    list: (search = '', section = 'discover', page = 0) => rpc('social_directory', { search_text: search, section, page_number: page }),
    recommend: (search = '', filter = 'all', page = 0) => rpc('social_recommendations', { search_text: search, match_filter: filter, page_number: page }),
    countries: () => rpc('social_globe_countries'),
    places: country => rpc('social_globe_places', { country_code: country }),
    listCountry: (country, search = '', page = 0) => rpc('social_country_directory', {
      country_code: country, search_text: search, page_number: page,
    }),
    listPlace: (country, city, school, search = '', page = 0) => rpc('social_globe_directory', {
      country_code: country, city_id: city, school_name: school, search_text: search, page_number: page,
    }),
    globeProfile: () => rpc('social_globe_profile'),
    searchCities: search => rpc('social_globe_city_search', { search_text: search }),
    saveGlobeProfile: (city, shareSchool, expectedSchool = null) => rpc('social_globe_save_profile', {
      city_id: city, share_school: shareSchool, expected_school: shareSchool ? expectedSchool : null,
    }),
    act: (peer, action) => rpc('social_friend_action', { peer_id: peer, action }),
    save(details) {
      if (!Object.hasOwn(details, 'discoverable')) return rpc('edit_profile_content', details);
      if (['subjects', 'international_experience', 'match_rooms', 'show_optional_details'].some(field => Object.hasOwn(details, field))) {
        const hasVisibility = Object.hasOwn(details, 'show_optional_details');
        return rpc(hasVisibility ? 'social_save_profile_visibility' : 'social_save_profile_details', {
          p_bio: details.bio, p_interests: details.interests, p_languages: details.languages,
          p_discoverable: details.discoverable, p_allow_requests: details.allow_requests,
          p_subjects: details.subjects ?? '', p_international_experience: details.international_experience ?? '',
          p_match_rooms: details.match_rooms ?? false,
          ...(hasVisibility ? { p_show_optional_details: details.show_optional_details } : {}),
        });
      }
      return rpc('social_save_profile', {
        bio: details.bio, interests: details.interests, languages: details.languages,
        discoverable: details.discoverable, allow_requests: details.allow_requests,
      });
    },
    watch(userId, changed) {
      if (!client) return () => {};
      const channel = client.channel(`friends:${userId}:${crypto.randomUUID()}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, changed)
        .subscribe(status => { if (status === 'SUBSCRIBED') changed(); });
      return () => { client.removeChannel(channel); };
    },
  };
}
