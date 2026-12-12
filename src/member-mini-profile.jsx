import React, { useCallback, useEffect, useRef } from 'react';
import { ArrowUpRight, Check, MapPin } from 'lucide-react';
import { Avatar } from './avatar';
import { MemberBadges } from './badges';
import { useAction, useResource } from './async-ui';
import { supabase } from './community';
import { MemberActions } from './member-actions';
import { memberError } from './members-api';
import { membersApi } from './members-client';
import { messagingApi } from './messaging';
import { messagingError } from './messaging-api';
import { ReputationStats } from './reputation.jsx';
import { roomById } from './rooms';
import { roomUrl } from './routing';
import './member-mini-profile.css';

export function MemberMiniProfile({ memberId, openConversation, onChanged }) {
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const load = useCallback(async signal => {
    const { data, error } = await supabase.rpc('member_mini_profile', { target_member: memberId }).abortSignal(signal);
    if (error || !data || data.id !== memberId) throw error || new Error('Member unavailable');
    return data;
  }, [memberId]);
  const { items: profile, error, refresh } = useResource(load);
  const action = useAction();
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden && document.hasFocus()) refresh();
    }, 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  // Never keep showing the previous payload on access denial or a failed refresh.
  if (error) return <div className="member-mini-status" role="alert">
    <p>This profile is unavailable. The member may have changed their privacy settings.</p>
    <button className="text-button" onClick={refresh}>Try again</button>
  </div>;
  if (!profile) return <div className="member-mini-status" role="status" aria-busy="true">
    <div className="member-mini-placeholder" aria-hidden="true" />Loading member profile…
  </div>;

  const changeFriendship = value => action.run(async () => {
    await membersApi.act(memberId, value);
    onChanged?.();
    await refresh();
  }, memberError);
  const message = () => action.run(async () => {
    const id = await messagingApi.start(memberId);
    if (active.current) openConversation(id);
  }, messagingError);
  const posts = profile.recent_posts?.filter(post => Object.hasOwn(roomById, post.room_id)) ?? [];

  return <div className="member-mini">
    <div className="member-mini-identity">
      <Avatar name={profile.name} userId={profile.id} path={profile.avatar_path} className="member-mini-avatar" />
      <div className="member-mini-title">
        <h3>{profile.name || 'Member'}</h3>
        {profile.username && <p>@{profile.username}</p>}
        {profile.country && <span className="member-mini-country"><MapPin size={14} aria-hidden="true" />{profile.country}</span>}
      </div>
    </div>
    <MemberBadges badges={profile.badges} />
    <div className="member-mini-actions" aria-busy={action.pending} aria-live="polite">
      {profile.relationship === 'friends' && <span className="member-friend-label"><Check size={15} /> Friends</span>}
      <MemberActions person={profile} pending={action.pending} onFriend={changeFriendship} onMessage={message} />
    </div>
    {action.error && <p className="error" role="alert">{action.error}</p>}
    {profile.bio && <p className="member-mini-bio">{profile.bio}</p>}
    {profile.interests && <p className="member-mini-interests"><strong>Interests</strong> {profile.interests}</p>}
    <ReputationStats summary={profile.reputation} own={profile.relationship === 'self'} />
    <section className="member-mini-posts" aria-label="Recent public posts">
      <h4>Recent public discussions</h4>
      {posts.length ? <ul>{posts.map(post => <li key={post.id}>
        <a href={roomUrl(post.room_id, 'posts', window.location, false, null, post.id)}>
          <span><strong>{post.title || post.excerpt?.slice(0, 70) || 'Discussion'}</strong>
            <small>{roomById[post.room_id].name}</small></span>
          <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </li>)}</ul> : <p>No public discussions yet.</p>}
    </section>
  </div>;
}
