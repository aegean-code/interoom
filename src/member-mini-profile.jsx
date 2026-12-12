import React, { useEffect, useState } from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import { Avatar } from './avatar';
import { MemberBadges } from './badges';
import { supabase } from './community';
import { ReputationStats } from './reputation.jsx';
import { roomById } from './rooms';
import { roomUrl } from './routing';
import './member-mini-profile.css';

export function MemberMiniProfile({ memberId }) {
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    if (!memberId || !supabase) {
      setState({ error: true });
      return;
    }
    let alive = true;
    setState({ loading: true });
    async function load() {
      const [profile, badges] = await Promise.allSettled([
        supabase.rpc('member_mini_profile', { target_member: memberId }),
        supabase.rpc('member_badges', { targets: [memberId] }),
      ]);
      if (!alive) return;
      if (profile.status === 'rejected' || profile.value.error || !profile.value.data) {
        setState({ error: true });
        return;
      }
      const safeBadges = badges.status === 'fulfilled' && !badges.value.error
        ? badges.value.data?.[memberId] : undefined;
      setState({ profile: profile.value.data, badges: safeBadges });
    }
    load();
    return () => { alive = false; };
  }, [memberId]);

  if (state.loading) return <p className="state" role="status">Loading member profile…</p>;
  if (state.error) return <p className="state" role="alert">This member's profile isn't available. They may have changed their privacy settings.</p>;

  const { profile, badges } = state;
  return <div className="member-mini">
    <div className="member-mini-identity">
      <Avatar name={profile.name} userId={profile.id} path={profile.avatar_path} className="member-mini-avatar" />
      <div className="member-mini-title">
        <h3>{profile.name || 'Member'}</h3>
        {profile.username && <p>@{profile.username}</p>}
        {profile.country && <span className="member-mini-country"><MapPin size={13} aria-hidden="true" />{profile.country}</span>}
      </div>
    </div>
    <MemberBadges badges={badges} />
    {profile.bio && <p className="member-mini-bio">{profile.bio}</p>}
    {profile.interests && <p className="member-mini-interests"><strong>Interests</strong> {profile.interests}</p>}
    <ReputationStats summary={profile.reputation} />
    <section className="member-mini-posts" aria-label="Recent public posts">
      <h4>Recent discussions</h4>
      {profile.recent_posts?.length ? <ul>
        {profile.recent_posts.map(post => <li key={post.id}>
          <a href={roomUrl(post.room_id, 'posts', window.location, false, null, post.id)}>
            <span><strong>{post.title || post.excerpt?.slice(0, 70) || 'Discussion'}</strong>
              <small>{roomById[post.room_id]?.name || 'Discussion'}</small></span>
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        </li>)}
      </ul> : <p>No public discussions yet.</p>}
    </section>
  </div>;
}
