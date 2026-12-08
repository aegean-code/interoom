import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Monitor, Moon, Sun } from 'lucide-react';
import { Status, useAction, useResource } from './async-ui';
import { authErrorMessage, emailRequests, sendAuthEmail } from './auth';
import { supabase } from './community';
import { GlobeProfile } from './globe-profile';
import { membersApi } from './members';
import { MessagingSettings, messagingApi } from './messaging';
import { notificationsApi } from './notifications';
import { roomUrl } from './routing';
import './settings.css';

const sections = [
  ['appearance', 'Appearance'], ['notifications', 'Notifications'], ['privacy', 'Privacy'],
  ['account', 'Account & Security'], ['accessibility', 'Accessibility'],
];
const themes = [['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System default', Monitor]];
const noticeCategories = [
  ['dm', 'Direct messages'], ['post_reply', 'Replies to my posts'], ['comment_reply', 'Replies to my comments'],
  ['mention', 'Mentions'], ['friend_request', 'Friend requests'], ['friend_accepted', 'Friend acceptances'],
  ['study_request', 'Study Group requests'], ['study_approved', 'Study Group approvals'],
  ['study_discussion', 'Study Group discussion replies', 'Also follows your post and comment reply preferences.'],
];
const profilePrivacy = [
  ['discoverable', 'Show me in member discovery', 'Your existing friends and pending requests can still see your card. Your name stays with discussions you join.'],
  ['show_optional_details', 'Share optional profile details', 'Members can see your bio and topics. These details can also appear in search and recommendations.'],
  ['allow_requests', 'Allow new friend requests'],
  ['match_rooms', 'Use shared rooms for recommendations', 'Room matches appear when both members allow them.'],
];
const profileDefaults = { discoverable: true, show_optional_details: true, allow_requests: true, match_rooms: false };

async function settingsRpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

function CheckSetting({ label, hint, checked, disabled, onChange }) {
  return <label className="settings-check">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
    <span>{label}{hint && <small>{hint}</small>}</span>
  </label>;
}

function Appearance() {
  const preferences = window.interoomPreferences;
  const [theme, setTheme] = useState(preferences.theme);
  return <fieldset className="settings-themes">
    <legend>Color theme</legend>
    <div className="theme-options">{themes.map(([value, label, Icon]) => <label key={value}>
      <Icon size={22} aria-hidden="true" />
      <span>{label}</span>
      <input type="radio" name="interoom-theme" value={value} checked={theme === value} onChange={() => {
        preferences.setTheme(value);
        setTheme(value);
      }} />
    </label>)}</div>
    <p className="settings-hint">System default follows your device’s color theme. Your choice is saved in this browser.</p>
  </fieldset>;
}

function Accessibility() {
  const preferences = window.interoomPreferences;
  const [reduced, setReduced] = useState(preferences.reducedMotion);
  return <CheckSetting label="Reduce motion" checked={reduced}
    hint="Pause decorative animations and transitions. Interoom also respects your device’s reduced motion setting."
    onChange={value => { preferences.setReducedMotion(value); setReduced(value); }} />;
}

function Notifications() {
  const resource = useResource(notificationsApi.preferences);
  const { run, pending, error } = useAction();
  return <>
    <h3>In-app notifications</h3>
    <p className="settings-hint">Choose which new alerts appear in the bell menu. Existing alerts and account security emails stay available.</p>
    <Status resource={resource} loading="Loading notification preferences…" />
    {resource.items && <div className="settings-checklist">{noticeCategories.map(([category, label, hint]) =>
      <CheckSetting key={category} label={label} hint={hint} checked={!resource.items.includes(category)} disabled={pending}
        onChange={enabled => run(async () => {
          await notificationsApi.setPreference(category, enabled);
          resource.update(items => enabled ? items.filter(item => item !== category) : [...items, category]);
        }, 'Couldn’t save your notification preference. Try again.')} />)}</div>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="settings-group"><h3>Browser notifications</h3><p className="settings-hint">Browser notifications are currently unavailable.</p></div>
  </>;
}

function ProfilePrivacyForm({ initial }) {
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { run, pending, error } = useAction();
  return <form onSubmit={event => {
    event.preventDefault();
    setSaved(false);
    run(async () => {
      await settingsRpc('set_profile_privacy', { show_in_discovery: values.discoverable, show_profile_details: values.show_optional_details,
        accept_friend_requests: values.allow_requests, match_discussion_rooms: values.match_rooms });
      setSaved(true);
    }, 'Couldn’t save your profile privacy. Try again.');
  }}>
    <h3>Profile and discovery</h3>
    <div className="settings-checklist">{profilePrivacy.map(([key, label, hint]) => <CheckSetting key={key} label={label} hint={hint}
      checked={values[key]} disabled={pending} onChange={value => { setSaved(false); setValues({ ...values, [key]: value }); }} />)}</div>
    {error && <p className="error" role="alert">{error}</p>}
    {saved && <p className="role-status" role="status">Profile privacy saved.</p>}
    <button className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save profile privacy'}</button>
  </form>;
}

function CampusSharing({ campus, onChanged }) {
  const { run, pending, error } = useAction();
  return <>
    <CheckSetting label="Include my campus in Student Globe counts" checked={campus.share_campus} disabled={pending}
      hint="An approved campus location can contribute to group counts when member discovery is on. Your individual affiliation stays private."
      onChange={share => run(async () => {
        await settingsRpc('set_campus_sharing', { expected_institution: campus.id, share_location: share });
        onChanged(campus.id, share);
      }, cause => cause.code === '40001' ? 'Your school affiliation changed. Reload Settings and try again.' : 'Couldn’t save campus sharing. Try again.')} />
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

function BlockedMembers({ refreshInbox }) {
  const [page, setPage] = useState(0);
  const list = useCallback(() => settingsRpc('list_blocked_members', { page_number: page }), [page]);
  const resource = useResource(list);
  const { run, pending, error } = useAction();
  const [notice, setNotice] = useState('');
  return <div className="settings-group">
    <h3>Blocked members</h3>
    <Status resource={resource} loading="Loading blocked members…" />
    {resource.items?.length === 0 && !page && <p className="settings-hint">You haven’t blocked anyone.</p>}
    {resource.items?.length > 0 && <ul className="settings-blocked">{resource.items.slice(0, 25).map(member => <li key={member.id}>
      <span>{member.name}</span>
      <button type="button" className="text-button" disabled={pending} aria-label={`Unblock ${member.name}`} onClick={() => run(async () => {
        await messagingApi.block(member.id, false);
        setNotice(`${member.name} unblocked.`);
        if (resource.items.length === 1 && page) setPage(page - 1);
        else await resource.refresh();
        await refreshInbox();
      }, 'Couldn’t unblock this member. Try again.')}>Unblock</button>
    </li>)}</ul>}
    {(page > 0 || resource.items?.length > 25) && <nav className="pagination" aria-label="Blocked member pages">
      <button type="button" className="text-button" disabled={!page || pending} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page + 1}</span>
      <button type="button" className="text-button" disabled={!(resource.items?.length > 25) || pending} onClick={() => setPage(page + 1)}>Next</button>
    </nav>}
    {error && <p className="error" role="alert">{error}</p>}
    {notice && <p className="role-status" role="status">{notice}</p>}
  </div>;
}

function Privacy({ userId, campus, onCampusChange, inbox, editProfile }) {
  const load = useCallback(async () => {
    const result = await supabase.from('member_details').select('discoverable,show_optional_details,allow_requests,match_rooms').eq('user_id', userId).maybeSingle();
    if (result.error) throw result.error;
    return { ...profileDefaults, ...result.data };
  }, [userId]);
  const profile = useResource(load);
  return <>
    <Status resource={profile} loading="Loading profile privacy…" />
    {profile.items && <ProfilePrivacyForm initial={profile.items} />}
    <div className="settings-group">
      {inbox.preferences ? <MessagingSettings api={messagingApi} values={inbox.preferences} refresh={inbox.refresh} /> : <>
        <h3>Messaging privacy</h3>
        {inbox.error ? <p className="error" role="alert">Couldn’t load messaging preferences. <button className="text-button" onClick={inbox.refresh}>Try again</button></p>
          : <p role="status">Loading messaging preferences…</p>}
      </>}
    </div>
    <div className="settings-group settings-location">
      <GlobeProfile api={membersApi} campus={campus} editBasic={editProfile} manageCampus />
      {campus && <CampusSharing key={campus.id} campus={campus} onChanged={onCampusChange} />}
    </div>
    <BlockedMembers refreshInbox={inbox.refresh} />
  </>;
}

function Account({ user, editProfile, editDetails, signOut }) {
  const load = useCallback(async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || data.user?.id !== user.id) throw error || new Error('Account changed');
    return data.user;
  }, [user.id]);
  const account = useResource(load);
  const { run, pending, error } = useAction();
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(emailRequests.remainingSeconds);
  const current = account.items ?? user;
  const methods = [...new Set(account.items?.identities?.map(identity => identity.provider) ?? [])];
  useEffect(() => {
    const timer = setInterval(() => setCooldown(emailRequests.remainingSeconds()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <>
    <dl className="settings-account">
      <dt>Email address</dt><dd>{current.email || 'No email address'}{current.email && <small>{current.email_confirmed_at ? 'Verified' : 'Unverified'}</small>}</dd>
      <dt>Connected sign-in methods</dt><dd>
        {account.items ? methods.length ? methods.map(method => ({ email: 'Email', google: 'Google' })[method] ?? method).join(', ') : 'No methods listed' :
          account.error ? <button className="text-button" onClick={account.refresh}>Try again</button> : <span role="status">Loading…</span>}
      </dd>
    </dl>
    <div className="dialog-actions">
      <button className="primary" onClick={editProfile}>Edit profile</button>
      {editDetails && <button className="text-button" onClick={editDetails}>Edit profile details</button>}
    </div>
    <div className="settings-group"><h3>Change password</h3>
      <p className="settings-hint">Open the newest password reset link in this browser to choose a new password.</p>
      <button className="account" disabled={pending || cooldown > 0 || !account.items?.email || !account.items.email_confirmed_at}
        onClick={() => run(async () => {
          setSent(false);
          try {
            await sendAuthEmail(supabase.auth, 'reset', { email: account.items.email, origin: window.location.origin });
            setSent(true);
          } finally { setCooldown(emailRequests.remainingSeconds()); }
        }, cause => authErrorMessage(cause, 'reset'))}>{cooldown ? `Send another link in ${cooldown}s` : 'Email a password reset link'}</button>
      {account.items?.email && !account.items.email_confirmed_at && <p className="settings-hint">Verify your email to request a reset link here.</p>}
      {sent && <p className="role-status" role="status">Check your inbox and spam folder for the reset link.</p>}
    </div>
    <div className="settings-group"><button className="text-button danger" disabled={pending}
      onClick={() => run(signOut, 'Couldn’t sign out. Try again.')}>Sign out</button></div>
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

export function SettingsPage({ section, select, close, user, eligible, signIn, editProfile, editDetails, signOut, campus, onCampusChange, inbox }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const active = sections.find(([value]) => value === section) ?? sections[0];
  const needsMember = section === 'notifications' || section === 'privacy';
  return <section className="settings-page" aria-labelledby="settings-heading">
    <div className="page-intro settings-heading">
      <button className="text-button back" onClick={close}><ArrowLeft size={16} /> Back</button>
      <h1 id="settings-heading" ref={heading} tabIndex={-1}>Settings</h1>
    </div>
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">{sections.map(([value, title]) => <a key={value}
        href={roomUrl(null, 'settings', window.location, false, null, null, null, { settingsSection: value })}
        aria-current={value === section ? 'page' : undefined} onClick={event => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          select(value);
        }}>{title}</a>)}</nav>
      <section className="settings-panel" aria-labelledby="settings-section">
        <h2 id="settings-section">{active[1]}</h2>
        {section === 'appearance' && <Appearance />}
        {section === 'accessibility' && <Accessibility />}
        {((needsMember && !eligible) || (section === 'account' && !user)) && <div className="settings-gated">
          <p>{user ? 'Verify your email and complete your profile to manage these preferences.' : 'Sign in to manage these settings.'}</p>
          <button className="primary" onClick={signIn}>{user ? 'Your account' : 'Sign in'}</button>
        </div>}
        {section === 'notifications' && eligible && <Notifications key={user.id} />}
        {section === 'privacy' && eligible && <Privacy key={user.id} userId={user.id} campus={campus} onCampusChange={onCampusChange} inbox={inbox} editProfile={editProfile} />}
        {section === 'account' && user && <Account key={user.id} user={user} editProfile={editProfile} editDetails={editDetails} signOut={signOut} />}
      </section>
    </div>
  </section>;
}
