import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Globe2, MessageCircle, Search, UserPlus, Users, X } from 'lucide-react';
import { supabase } from './community';
import { messagingApi } from './messaging';
import { createMembersApi, memberError } from './members-api';
import { Avatar, AvatarEditor } from './avatar';
import { GlobeProfile } from './globe-profile';
import './members.css';
import { StudentBadge } from './trust';
import { MemberBadges, ProfileBadges } from './badges';

export const membersApi = createMembersApi(supabase);
const tabs = [['discover', 'Discover'], ['recommended', 'For you'], ['friends', 'Friends'], ['requests', 'Requests']];
const matchFilters = [
  ['all', 'Any match'], ['interests', 'Interests'], ['languages', 'Languages'], ['subjects', 'Academic subjects'],
  ['communities', 'Discussion rooms'], ['friends', 'Mutual friends'], ['experience', 'International experiences'],
];
const countryNames = new Intl.DisplayNames('en', { type: 'region' });

function ProfileDetails({ userId, initial, save, cancel, editBasic, badges }) {
  const [values, setValues] = useState({ subjects: '', international_experience: '', match_rooms: false, show_optional_details: true, ...initial });
  const [pending, setPending] = useState(false), [error, setError] = useState('');
  const busy = useRef(false);
  const update = (key, value) => setValues(old => ({ ...old, [key]: value }));
  return <form className="dialog-form member-profile-form" onSubmit={async event => {
    event.preventDefault(); if (busy.current) return; busy.current = true; setPending(true); setError('');
    try { await save(values); } catch (e) { setError(memberError(e)); } finally { busy.current = false; setPending(false); }
  }}>
    <div className="member-section-title"><h2>A little about you</h2><button type="button" className="icon-button" aria-label="Close profile details" disabled={pending} onClick={cancel}><X size={19} /></button></div>
    <p>Use Profile privacy below to choose whether optional details appear on your card or in recommendations.</p>
    <AvatarEditor userId={userId} name="You" path={initial.avatar_path} disabled={pending} />
    <ProfileBadges badges={badges} />
    <label>Bio<textarea rows={3} maxLength={280} value={values.bio} onChange={e => update('bio', e.target.value)} placeholder="What brought you here?" /></label>
    <label>Interests<input maxLength={160} value={values.interests} onChange={e => update('interests', e.target.value)} placeholder="Robotics, football, films…" /><small>Separate interests with commas.</small></label>
    <label>Languages spoken<input maxLength={120} value={values.languages} onChange={e => update('languages', e.target.value)} placeholder="Turkish, English…" /><small>Separate languages with commas.</small></label>
    <label>Academic subjects (optional)<input maxLength={160} value={values.subjects} onChange={e => update('subjects', e.target.value)} placeholder="IB, chemistry, economics…" /><small>Separate subjects with commas.</small></label>
    <label>International experiences (optional)<input maxLength={180} value={values.international_experience} onChange={e => update('international_experience', e.target.value)} placeholder="Student exchange, studying abroad…" /><small>Use short, comma-separated topics for recommendations.</small></label>
    <fieldset className="profile-privacy">
      <legend>Profile privacy</legend>
      <label className="member-setting"><input type="checkbox" checked={values.show_optional_details} onChange={e => update('show_optional_details', e.target.checked)} /><span>Share optional profile details<small>Bio, interests, languages, subjects, and international experiences stay saved when hidden from other members, search, and recommendations.</small></span></label>
      <label className="member-setting"><input type="checkbox" checked={values.discoverable} onChange={e => update('discoverable', e.target.checked)} /><span>Show me in member discovery<small>Turning this off keeps your profile available to existing friends and pending requests.</small></span></label>
      <label className="member-setting"><input type="checkbox" checked={values.allow_requests} onChange={e => update('allow_requests', e.target.checked)} /><span>Allow new friend requests</span></label>
      <label className="member-setting"><input type="checkbox" checked={values.match_rooms} onChange={e => update('match_rooms', e.target.checked)} /><span>Use shared discussion rooms for recommendations<small>Room matches appear when both students choose this setting.</small></span></label>
    </fieldset>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save details'}</button><button type="button" className="text-button" disabled={pending} onClick={editBasic}>Edit name and school</button></div>
  </form>;
}

function ProfileTopics({ interests, languages, subjects }) {
  const groups = [['Interests', interests], ['Languages', languages], ['Subjects', subjects]];
  return <dl className="profile-topics">
    {groups.map(([label, value]) => {
      const tags = [...new Set((value ?? '').split(/[,;\n]+/).map(tag => tag.trim()).filter(Boolean))].slice(0, 8);
      return tags.length > 0 && <div key={label}><dt>{label}</dt>
        <dd><ul className="member-tags" aria-label={label}>{tags.map(tag => <li key={tag}>{tag}</li>)}</ul></dd></div>;
    })}
  </dl>;
}

export function MembersPage({
  userId, eligible, signIn, openConversation, countryCode = null, cityId = null, schoolName = null, clearCountry,
  startEditing = false, editDetails = false, startRecommended = false, clearRecommendations, clearProfileEdit,
  campus = null, profileLocationKey, editBasic = signIn, onReport, onInvite, api = membersApi, messageApi = messagingApi,
}) {
  const placeKey = JSON.stringify([countryCode, cityId, schoolName, startRecommended]);
  const [directory, setDirectory] = useState({ placeKey, section: startRecommended ? 'recommended' : 'discover', draft: '', query: '', page: 0 });
  const requestedProfileTab = editDetails ? 'details' : startEditing ? 'globe' : null;
  const [profileTab, setProfileTab] = useState(requestedProfileTab);
  const [profileLink, setProfileLink] = useState(requestedProfileTab);
  const [data, setData] = useState(null), [pending, setPending] = useState(false), [error, setError] = useState('');
  const request = useRef(0), busy = useRef(false);
  const { section, draft, query, page, match = 'all' } = directory;
  if (directory.placeKey !== placeKey) {
    const nextSection = countryCode ? 'discover' : startRecommended ? 'recommended' : section;
    setDirectory({ placeKey, section: nextSection, draft: '', query: '', page: 0 });
    setError('');
  }
  if (profileLink !== requestedProfileTab) {
    setProfileLink(requestedProfileTab);
    if (requestedProfileTab) setProfileTab(requestedProfileTab);
  }
  const country = section === 'discover' ? countryCode : null;
  const city = country ? cityId : null;
  const school = country ? schoolName : null;
  const key = JSON.stringify([userId, section, country, city, school, query, page, match]);
  const refresh = useCallback(async () => {
    if (!eligible) return;
    const version = ++request.current;
    try {
      let result;
      if (city || school) result = await api.listPlace(country, city, school, query, page);
      else if (country) result = await api.listCountry(country, query, page);
      else if (section === 'recommended') result = await api.recommend(query, match, page);
      else result = await api.list(query, section, page);
      if (version !== request.current) return;
      if (page > 0 && !result.items.length) {
        setDirectory(previous => ({ ...previous, page: Math.max(0, Math.ceil(result.total / 24) - 1) }));
        return;
      }
      setData(current => ({ ...result, key, placeKey, badges: current?.key === key ? current.badges : undefined }));
      if (api.badges) {
        try {
          const badges = await api.badges([userId, ...result.items.map(person => person.id)]);
          if (version === request.current) setData(current => ({ ...current, badges }));
        } catch { /* The directory remains usable if badge information is unavailable. */ }
      }
    }
    catch (e) { if (version === request.current) setData({ key, loadError: memberError(e) }); }
  }, [api, eligible, userId, country, city, school, query, section, page, match, key, placeKey]);
  const latestRefresh = useRef(refresh);
  useEffect(() => {
    latestRefresh.current = refresh;
    if (!eligible) return;
    let debounce;
    const changed = () => { clearTimeout(debounce); debounce = setTimeout(refresh, 150); };
    const recover = () => { if (!document.hidden) refresh(); };
    const stop = api.watch(userId, changed); refresh();
    const timer = setInterval(recover, 30_000); window.addEventListener('focus', recover); document.addEventListener('visibilitychange', recover);
    return () => { request.current++; stop(); clearInterval(timer); clearTimeout(debounce); window.removeEventListener('focus', recover); document.removeEventListener('visibilitychange', recover); };
  }, [api, userId, eligible, refresh]);
  const visible = data?.key === key ? data : null;
  const place = data?.placeKey === placeKey ? data.place : null;
  const countryName = country ? place?.country?.label || countryNames.of(country) : null;
  const placeLabel = [countryName, city ? place?.city?.label || 'Selected city' : null,
    place?.campus?.name || (school && /^[a-f0-9-]{36}$/i.test(school) ? 'Selected campus' : school),
    place?.campus?.label].filter(Boolean).join(' · ');
  function changeSection(next) {
    setDirectory({ placeKey, section: next, draft: '', query: '', page: 0 });
    setError('');
    if (countryCode && next !== 'discover') clearCountry();
    if (startRecommended && next !== 'recommended') clearRecommendations?.();
  }
  async function act(action) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError('');
    try { await action(); await latestRefresh.current(); } catch (e) { setError(memberError(e)); }
    finally { busy.current = false; setPending(false); }
  }
  function closeProfile() {
    setProfileTab(null);
    if (requestedProfileTab) clearProfileEdit?.();
  }
  const header = <div className="member-page-heading"><div className="page-intro"><span className="welcome-eyebrow">Different places. Familiar faces.</span><h1>Find your people.</h1><p>Meet fellow students, find shared interests, and keep in touch.</p></div>{eligible && <div className="dialog-actions">{onInvite && <button className="text-button" onClick={onInvite}>Invite friends</button>}<button className="account" aria-expanded={Boolean(profileTab)} disabled={!profileTab && !visible?.own} onClick={() => profileTab ? closeProfile() : setProfileTab('details')}>My profile</button></div>}</div>;
  if (!userId || !eligible) return <section>{header}<div className="join-state"><Users size={32} /><h2>Make a connection.</h2><p>Sign in with a verified account and complete your profile to meet other members.</p><button className="primary" onClick={signIn}>Sign in or complete profile</button></div></section>;
  return <section className="members-page">{header}
    {profileTab && <div className="member-profile-edit">
      <div className="view-switch member-profile-tabs" role="group" aria-label="Profile sections">
        <button aria-pressed={profileTab === 'details'} onClick={() => setProfileTab('details')}>Profile details</button>
        <button aria-pressed={profileTab === 'globe'} onClick={() => setProfileTab('globe')}>Student Globe</button>
      </div>
      {profileTab === 'globe' ? <GlobeProfile key={profileLocationKey} api={api} campus={campus} editBasic={editBasic} close={closeProfile} focusHeading={startEditing} /> :
        visible?.own && <ProfileDetails userId={userId} badges={visible.badges?.[userId] ?? (visible.badges ? [] : undefined)} initial={visible.own} cancel={closeProfile} editBasic={editBasic} save={async values => { await api.save(values); closeProfile(); await latestRefresh.current(); }} />}
    </div>}
    <div className="members-toolbar"><div className="view-switch">{tabs.map(([value, label]) => <button key={value} aria-pressed={section === value} onClick={() => changeSection(value)}>{label}{value === 'requests' && visible?.incoming_count > 0 && <span className="unread-badge" aria-label={`${visible.incoming_count} incoming friend requests`}>{visible.incoming_count}</span>}{value === 'friends' && visible?.friends_count > 0 && <span className="member-count">{visible.friends_count}</span>}</button>)}</div>
      <form className="member-search-form" onSubmit={event => { event.preventDefault(); setDirectory(previous => ({ ...previous, query: draft.trim(), page: 0 })); }}>
        <label className="sr-only" htmlFor={`member-search-${userId}`}>Search members</label>
        <input id={`member-search-${userId}`} type="search" value={draft} maxLength={80} onChange={event => setDirectory({ ...directory, draft: event.target.value })} placeholder={country ? 'Name or interest' : 'Name, country or interest'} />
        <button className="icon-button" aria-label="Search members"><Search size={19} /></button>
      </form>
    </div>
    {section === 'recommended' && <label className="member-match-filter">Match by<select value={match} onChange={event => setDirectory(previous => ({ ...previous, match: event.target.value, page: 0 }))}>
      {matchFilters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>}
    {country && <button className="account member-country-filter" aria-label={`Clear ${city || school ? 'location' : 'country'} filter for ${placeLabel}`} onClick={clearCountry}>
      <Globe2 size={15} aria-hidden="true" /><span>{placeLabel}</span><X size={15} aria-hidden="true" />
    </button>}
    {visible?.incoming_count > 0 && section !== 'requests' && <button className="member-request-banner" onClick={() => changeSection('requests')}><UserPlus size={18} /><span>You have {visible.incoming_count} friend {visible.incoming_count === 1 ? 'request' : 'requests'}.</span><span>View requests →</span></button>}
    {!visible && <p className="state" role="status">Finding members…</p>}
    {visible?.loadError && <p className="state" role="alert">{visible.loadError} <button className="text-button" onClick={refresh}>Try again</button></p>}
    {error && <p className="error" role="alert">{error}</p>}
    {visible?.items?.length === 0 && <div className="member-empty"><Users size={30} />
      {country ? <><h2>{city || school ? 'No members match this location.' : query ? `No matches for ${countryName}.` : `No members list ${countryName} yet.`}</h2>
        <p>{query ? 'Try another name or interest.' : 'Clear the filter to explore all discoverable members.'}</p></> :
        section === 'recommended' ? <><h2>No recommendations match yet.</h2><p>Try another filter or add interests, languages or subjects to your profile.</p></> :
        <><h2>{query ? 'No matches yet.' : section === 'friends' ? 'Every friendship starts with hello.' : section === 'requests' ? 'No pending requests.' : 'More people will arrive soon.'}</h2><p>{query ? 'Try another name, country or interest.' : section === 'friends' ? 'Explore the community and send your first friend request.' : section === 'requests' ? 'Requests you send and receive will appear here.' : 'Come back soon to meet other members.'}</p></>}
      {section !== 'discover' && <button className="text-button" onClick={() => changeSection('discover')}>Discover members</button>}
    </div>}
    <div className="member-grid">{visible?.items?.map(person => <article className="member-card" key={person.id}>
      <header><Avatar name={person.name} userId={person.id} path={person.avatar_path} className="dm-avatar" /><div><h2>{person.name}</h2>{person.username && <small>@{person.username}</small>}</div>{person.relationship === 'friends' && <span className="member-friend-label"><Check size={14} /> Friends</span>}</header>
      {(person.country) && <p className="member-location"><Globe2 size={14} aria-hidden="true" />{person.country}</p>}
      <StudentBadge verification={person.verified_school || null} />
      <MemberBadges badges={visible.badges?.[person.id]} skipVerified={Boolean(person.verified_school)} />
      {person.bio && <p className="member-bio">{person.bio}</p>}
      {(person.interests || person.languages || person.subjects) && <ProfileTopics interests={person.interests} languages={person.languages} subjects={person.subjects} />}
      {person.reasons?.length > 0 && <ul className="member-match-reasons" aria-label="Why you matched">
        {person.reasons.map(reason => <li key={reason}>{reason}</li>)}
      </ul>}
      <div className="member-card-actions">
        {person.relationship === 'none' && person.allow_requests && <button className="primary" disabled={pending} onClick={() => act(() => api.act(person.id, 'request'))}><UserPlus size={15} /> Add friend</button>}
        {person.relationship === 'incoming' && <><button className="primary" disabled={pending} onClick={() => act(() => api.act(person.id, 'accept'))}><Check size={15} /> Accept request</button><button className="text-button" disabled={pending} onClick={() => act(() => api.act(person.id, 'decline'))}>Decline</button></>}
        {person.relationship === 'outgoing' && <><span className="member-pending">Request sent</span><button className="text-button" disabled={pending} onClick={() => act(() => api.act(person.id, 'cancel'))}>Cancel request</button></>}
        {person.can_message && <button className="account" disabled={pending} onClick={() => act(async () => openConversation(await messageApi.start(person.id)))}><MessageCircle size={15} /> Message</button>}
        {onReport && <button className="text-button" type="button" aria-label={`Report ${person.name}`} onClick={() => onReport({ kind: 'user', id: person.id })}>Report member</button>}
        {person.relationship === 'friends' && <button className="text-button member-remove" disabled={pending} onClick={() => act(() => api.act(person.id, 'remove'))}>Remove friend</button>}
      </div>
    </article>)}</div>
    {visible?.total > 24 && <div className="member-pagination">
      <button className="account" disabled={page === 0} onClick={() => setDirectory(previous => ({ ...previous, page: previous.page - 1 }))}>Previous</button>
      <span>Page {page + 1} of {Math.max(1, Math.ceil(visible.total / 24))}</span>
      <button className="account" disabled={(page + 1) * 24 >= visible.total} onClick={() => setDirectory(previous => ({ ...previous, page: previous.page + 1 }))}>Next</button>
    </div>}
  </section>;
}
