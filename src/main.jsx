import React, { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Bookmark, Compass, Flag, Globe2, GraduationCap, Hash, Heart, ShieldCheck,
  Mail, Menu, MessageCircle, Pause, Pin, Play, Plus, School, Search, Send, Settings, Trash2, Users, X,
} from 'lucide-react';
import {
  addEntry, deleteEntry, getFeedPage, getAdminStatus, getMessages, getProfile, saveReply,
  getRegistrationStatus, getReplies, getRoomMemberships, publishPost, reportEntry, saveOptionalRegistration,
  saveProfile, saveRegistration, searchInstitutions, setPostBookmark, setReaction, setRoomMembership, supabase,
} from './community';
import { postFeedPageSize } from './posts';
import { WorldQuestion, worldQuestionApi } from './world-question';
import { ShareDiscussion } from './sharing.jsx';
import { newPoll, PollFields, PostPoll } from './polls';
import { PostImagePicker, PostImages, uploadPostImage } from './post-images';
import { roomById, rooms } from './rooms';
import { campusIdFromRoom, currentRoute, roomUrl, studyGroupIdFromRoom } from './routing';
import { Disclosure } from './disclosure';
import { Status, useAction, useResource, useConfirmation } from './async-ui';
import { CampusPage } from './campus';
import { campusApi } from './campus-api';
import { StudyGroupsPage, StudyResourceText, moderateStudyPost } from './study-groups';
import { GettingStarted } from './getting-started';
import { AmbassadorBadge, AmbassadorDirectory } from './ambassadors';
import { AccountBadges, MemberBadges } from './badges';
import { authCallbackFailure, authErrorMessage, cleanAuthCallbackUrl, emailRequests, googleSignInAvailable, googleSignInUrl, initialAuthSession, sendAuthEmail } from './auth';
import { MessagesPage, UnreadBadge, useMessaging } from './messaging';
import { NotificationBell, useNotifications, useRoomReadMarker } from './notifications';
import { clearInvitation, invitationCode, readInvitation } from './invitations';
import { InvitationDashboard } from './invitations.jsx';
import './members.css';
import { Avatar, AvatarEditor, AvatarProvider } from './avatar';
import { MemberMiniProfile } from './member-mini-profile';
import { AdminPanel, StudentBadge, StudentVerification } from './trust';
import { RegistrationFields, registrationFields, validateRegistration } from './registration';
import { HelpLinks, HelpPage, isHelpView } from './safety';
import './settings.css';
import { useMotionVisible } from './motion';
import './fonts.css';
import './style.css';
import './motion.css';

const loadGlobe = () => import('./student-globe');
const GlobePage = lazy(loadGlobe);
const SettingsPage = lazy(() => import('./settings').then(module => ({ default: module.SettingsPage })));
const MembersPage = lazy(() => import('./members').then(module => ({ default: module.MembersPage })));
function prepareGlobe() {
  if (!navigator.connection?.saveData) loadGlobe().catch(() => {});
}
const timestamp = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const kinds = { posts: 'post', replies: 'reply', messages: 'message' };
const feedFilters = [['recent', 'All rooms'], ['joined', 'Joined rooms'], ['saved', 'Saved']];
const feedOrders = [['latest', 'Latest'], ['trending', 'Trending'], ['popular', 'Popular']];

function OrbitalGlobe({ onExplore }) {
  const [paused, setPaused] = useState(false);
  const art = useRef(null);
  const visible = useMotionVisible(art);
  return <div ref={art} className={`globe-art ${paused || !visible ? 'globe-paused' : ''}`}>
    <div className="globe-target">
      <button type="button" className="globe-visual-link" onPointerEnter={prepareGlobe} onFocus={prepareGlobe} onClick={onExplore} aria-label="Explore the Student Globe" title="Explore the Student Globe" />
      <div className="globe-illustration" aria-hidden="true">
        <svg className="globe-orbit" viewBox="0 0 220 220">
          <defs><path id="globe-type-path" d="M 110,110 m -98,0 a 98,98 0 1,1 196,0 a 98,98 0 1,1 -196,0" /></defs>
          <text><textPath href="#globe-type-path" textLength="615">INTEROOM · AROUND THE WORLD · INTEROOM · AROUND THE WORLD · </textPath></text>
        </svg>
        <div className="globe-tilt"><div className="globe-sphere">
          <div className="globe-meridians">{[0, 45, 90, 135].map(angle => <span key={angle} style={{ transform: `rotateY(${angle}deg)` }} />)}</div>
          <span className="globe-equator" /><span className="globe-latitude globe-north" /><span className="globe-latitude globe-south" />
        </div></div>
        <svg className="globe-star" viewBox="0 0 32 32"><path d="M16 2v28M2 16h28M6 6l20 20M6 26L26 6" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
      </div>
    </div>
    <button className="globe-toggle" aria-label={paused ? 'Play motion on globe' : 'Pause motion on globe'} onClick={() => setPaused(value => !value)}>
      {paused ? <Play size={11} /> : <Pause size={11} />} {paused ? 'Play motion' : 'Pause motion'}
    </button>
  </div>;
}

function Modal({ title, close, children, busy = false, anchor }) {
  const dialog = useRef(null);
  const headingId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    const previous = anchor ?? document.activeElement;
    element.showModal();
    const position = () => {
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const width = element.offsetWidth;
      const left = rect.right + width + 22 < window.innerWidth ? rect.right + 12 : rect.left - width - 12;
      const fits = window.innerWidth >= 960 && left >= 12 && rect.top >= 0 && rect.bottom <= window.innerHeight;
      element.classList.toggle('member-anchored', fits);
      if (fits) {
        element.style.setProperty('--profile-x', left + 'px');
        element.style.setProperty('--profile-y', Math.max(16, Math.min(rect.top - 48, window.innerHeight - 680)) + 'px');
      }
    };
    position();
    if (anchor) window.addEventListener('resize', position);
    return () => {
      window.removeEventListener('resize', position);
      element.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [anchor]);

  return (
    <dialog ref={dialog} className={anchor ? 'member-dialog' : undefined} aria-labelledby={headingId}
      onClick={event => {
        if (!anchor || event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
      }} onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
      <div className="dialog-title">
        <h2 id={headingId}>{title}</h2>
        <button className="icon-button" aria-label="Close" disabled={busy} onClick={close}><X size={20} /></button>
      </div>
      {children}
    </dialog>
  );
}

function AuthForm({ userId, profile, registration, metadata, recovery, initialMode = 'login', initialNotice = '', invitation, onClearInvitation, onSaved, onSignOut, onWelcome, onInvite }) {
  const [mode, setMode] = useState(initialMode);
  const [emailSelected, setEmailSelected] = useState(!['login', 'signup'].includes(initialMode));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordAgain, setPasswordAgain] = useState('');
  const [name, setName] = useState((profile?.name ?? metadata?.name ?? metadata?.full_name ?? '').slice(0, 40));
  const [country, setCountry] = useState(profile?.country ?? metadata?.country ?? '');
  const [school, setSchool] = useState(profile?.school ?? metadata?.school ?? '');
  const [username, setUsername] = useState(profile?.username ?? '');
  const [useInstitution, setUseInstitution] = useState(Boolean(registration?.institution));
  const [institution, setInstitution] = useState(() => registrationFields(registration?.institution, metadata?.registration));
  const structured = !recovery && (userId ? registration?.required || useInstitution : mode === 'signup');
  const needsOnboarding = registration?.required && !registration.complete;
  const [useInvitation, setUseInvitation] = useState(true);
  const referral = invitationCode(metadata?.invitation_code) || invitation;
  const [sent, setSent] = useState('');
  const [linkError, setLinkError] = useState(initialNotice);
  const [cooldown, setCooldown] = useState(emailRequests.remainingSeconds);
  const [googleEnabled, setGoogleEnabled] = useState(null);
  const { run, pending, error, clearError } = useAction();
  useEffect(() => {
    if (userId || recovery || !supabase) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    googleSignInAvailable(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, { signal: controller.signal })
      .then(enabled => { if (active) setGoogleEnabled(enabled); clearTimeout(timer); });
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [userId, recovery]);
  useEffect(() => {
    const timer = setInterval(() => setCooldown(emailRequests.remainingSeconds()), 1000);
    return () => clearInterval(timer);
  }, []);
  const sendsEmail = !userId && !recovery && ['signup', 'reset', 'verify'].includes(mode);
  if (!supabase) return <p>Account setup is temporarily unavailable.</p>;
  function changeMode(next) {
    if (pending) return;
    setMode(next); setSent(''); setLinkError(''); clearError(); setPassword(''); setPasswordAgain('');
    setCooldown(emailRequests.remainingSeconds());
  }
  function continueWithGoogle() {
    run(async () => {
      setSent(''); setLinkError('');
      window.location.assign(await googleSignInUrl(supabase.auth, window.location.origin));
    }, cause => authErrorMessage(cause, 'google'));
  }
  function submit(event) {
    event.preventDefault();
    run(async () => {
      setSent(''); setLinkError('');
      try {
        if (recovery) {
          if (password !== passwordAgain) throw { code: 'passwords_do_not_match' };
          const result = await supabase.auth.updateUser({ password });
          if (result.error) throw result.error;
          onSaved(profile);
        } else if (userId) {
          const next = { name: name.trim(), country: country.trim(), school: school.trim(), username: username.trim().toLowerCase() || null };
          if (structured) {
            const [savedProfile, status] = await saveRegistration(userId, next, validateRegistration(institution), needsOnboarding && useInvitation ? referral : null);
            onSaved(savedProfile, status);
          } else if (registration?.institution) {
            const [savedProfile, status] = await saveOptionalRegistration(userId, next);
            onSaved(savedProfile, status);
          } else {
            onSaved(await saveProfile(userId, next, Boolean(profile)));
          }
        } else if (sendsEmail) {
          const result = await sendAuthEmail(supabase.auth, mode, {
            email, password, origin: window.location.origin,
            profile: mode === 'signup' ? { name: name.trim(), registration: validateRegistration(institution),
              ...(useInvitation && referral ? { invitation_code: referral } : {}) } : undefined,
          });
          if (mode === 'signup' && !useInvitation) onClearInvitation();
          if (mode === 'reset') setSent('If an account exists for that email, you’ll receive a reset link. Check your inbox and spam folder. Open the newest email in this same browser.');
          else if (mode === 'verify') setSent('If that email has an unconfirmed account, you’ll receive a verification link. Check your inbox and spam folder. Open the newest email in this same browser.');
          else setSent(result.data.session ? 'Account created. Finish setting up your profile.' : 'Check your inbox and spam folder for a verification link. Open the newest email in this same browser. If you already have an account, try signing in or resetting your password.');
        } else {
          const result = await supabase.auth.signInWithPassword({ email: email.trim(), password });
          if (result.error) throw result.error;
        }
      } finally { setCooldown(emailRequests.remainingSeconds()); }
    }, cause => authErrorMessage(cause, recovery ? 'password' : userId ? 'profile' : mode));
  }
  if (!userId && !recovery && !emailSelected) return <div className="dialog-form auth-form auth-choice" aria-busy={pending}>
    <div className="auth-welcome">
      <span className="auth-globe-stamp" aria-hidden="true"><img src="/favicon.svg" width="72" height="72" alt="" /></span>
      <span className="auth-eyebrow">A world of shared experiences</span>
      <h3>Make yourself at home.</h3>
      <p>Meet people who know what it’s like to start somewhere new.</p>
    </div>
    {googleEnabled !== false && <button type="button" className="google-sign-in" disabled={pending || !googleEnabled} onClick={continueWithGoogle}>
      <img src="/google-g.png" width="20" height="20" alt="" /><span>{pending ? 'Opening Google…' : 'Continue with Google'}</span>
    </button>}
    {googleEnabled === false ? <p role="status">Google sign-in is temporarily unavailable. You can continue with email.</p> : <div className="auth-divider"><span>or</span></div>}
    <button type="button" className="primary auth-email-choice" disabled={pending} onClick={() => { setEmailSelected(true); clearError(); setLinkError(''); }}>
      <Mail size={19} aria-hidden="true" /> Continue with email <ArrowRight size={17} aria-hidden="true" />
    </button>
    {linkError && <p className="error" role="alert">{linkError}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <HelpLinks registration />
    <p className="auth-choice-footer">{mode === 'signup' ? 'Already part of Interoom?' : 'New to Interoom?'}{' '}
      <button type="button" className="text-button" disabled={pending} onClick={() => { changeMode(mode === 'signup' ? 'login' : 'signup'); setEmailSelected(true); }}>{mode === 'signup' ? 'Sign in' : 'Create an account'}</button>
    </p>
  </div>;
  return <form className="dialog-form auth-form" onSubmit={submit} aria-busy={pending}>
    {!userId && !recovery && <button type="button" className="text-button auth-back" disabled={pending} onClick={() => { setEmailSelected(false); setPassword(''); setPasswordAgain(''); setSent(''); clearError(); setLinkError(''); setMode('login'); }}><ArrowLeft size={15} aria-hidden="true" /> All sign-in options</button>}
    {!userId && !recovery && <div className="view-switch">{[['login', 'Sign in'], ['signup', 'Create account']].map(([value, label]) =>
      <button key={value} type="button" disabled={pending} aria-pressed={mode === value} onClick={() => changeMode(value)}>{label}</button>)}</div>}
    {sent && <p role="status">{sent}</p>}
    {linkError && <p className="error" role="alert">{linkError}</p>}
    {!userId && mode === 'reset' && <p>Enter the email you used to register. We’ll send you a link to choose a new password.</p>}
    {!userId && mode === 'verify' && <p>Enter the email you registered with to request a new verification link.</p>}
    {!userId && !recovery && <label>Email<input type="email" required disabled={pending} autoComplete="email" value={email} onChange={e => { setEmail(e.target.value); setSent(''); clearError(); }} /></label>}
    {(recovery || (!userId && ['login', 'signup'].includes(mode))) && <label>{recovery ? 'New password' : 'Password'}<input type="password" required disabled={pending} minLength={mode === 'login' && !recovery ? 1 : 8} autoComplete={mode === 'login' && !recovery ? 'current-password' : 'new-password'} value={password} onChange={e => setPassword(e.target.value)} /></label>}
    {recovery && <label>Confirm new password<input type="password" required minLength={8} autoComplete="new-password" value={passwordAgain} onChange={e => setPasswordAgain(e.target.value)} /></label>}
    {userId && profile && !recovery && <AvatarEditor userId={userId} name={profile.name} path={profile.avatar_path} disabled={pending} />}
    {!recovery && (userId || mode === 'signup') && <>
      <label>Display name<input required minLength={2} maxLength={40} autoComplete="nickname" value={name} onChange={e => setName(e.target.value)} /></label>
      {userId && <label>Username (optional)<input minLength={3} maxLength={24} pattern="[a-z][a-z0-9_]{2,23}" placeholder="your_username" autoCapitalize="none" value={username} onChange={e => setUsername(e.target.value.toLowerCase())} /><small>3–24 letters, numbers or underscores. Start with a letter.</small></label>}
      {structured ? <RegistrationFields value={institution} onChange={setInstitution} search={searchInstitutions} disabled={pending} /> : <>
        <label>School or university (optional)<input maxLength={120} value={school} onChange={e => setSchool(e.target.value)} /></label>
        <label>Country (optional)<input maxLength={60} value={country} onChange={e => setCountry(e.target.value)} /></label>
      </>}
      {userId && !registration?.required && !useInstitution && <button type="button" className="text-button" disabled={pending} onClick={() => setUseInstitution(true)}>Choose a campus from the institution list</button>}
      {userId && !registration?.required && useInstitution && <button type="button" className="text-button" disabled={pending} onClick={() => setUseInstitution(false)}>Use optional profile fields</button>}
      {userId && profile && registration?.complete && <AccountBadges userId={userId}>
        <AmbassadorBadge appointment={profile.ambassadors} /><StudentBadge verification={profile.student_verifications} />
      </AccountBadges>}
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    {!recovery && referral && (needsOnboarding || (!userId && mode === 'signup')) && <label className="registration-share">
      <input type="checkbox" checked={useInvitation} onChange={event => setUseInvitation(event.target.checked)} /> Use this invitation
    </label>}
    {!recovery && (mode === 'signup' || needsOnboarding) && <HelpLinks registration />}
    {sendsEmail && cooldown > 0 && <p>Another email request will be available in {cooldown}s. Delivery may take longer if the service is busy.</p>}
    <div className="dialog-actions"><button className="primary" disabled={pending || (sendsEmail && cooldown > 0)}>{pending ? 'Please wait…' : recovery ? 'Save new password' : userId ? (needsOnboarding ? 'Finish registration' : 'Save profile') : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : mode === 'verify' ? 'Resend verification email' : 'Sign in'}</button>
    {profile && registration?.required && registration.complete && !recovery && <button type="button" className="text-button" disabled={pending} onClick={onWelcome}>Getting started</button>}
    {profile && onInvite && !recovery && <button type="button" className="text-button" disabled={pending} onClick={onInvite}>Invite friends</button>}
    {userId ? <button type="button" className="text-button" disabled={pending} onClick={() => run(onSignOut)}>Sign out</button> :
      <>
        {mode !== 'reset' && <button type="button" className="text-button" disabled={pending} onClick={() => changeMode('reset')}>Forgot password?</button>}
        {mode !== 'verify' && <button type="button" className="text-button" disabled={pending} onClick={() => changeMode('verify')}>Resend verification email</button>}
      </>}
    </div>
  </form>;
}

function Compose({ selectedRoom, space, close, onPosted }) {
  const [roomId, setRoomId] = useState(selectedRoom || 'general');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [images, setImages] = useState([]);
  const [poll, setPoll] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [status, setStatus] = useState('');
  const uploaded = useRef(new Map());
  const requestId = useRef(null);
  const { run, pending, error } = useAction();

  function submit(event) {
    event.preventDefault();
    if (!body.trim() || preparing) return;
    run(async () => {
      requestId.current ??= crypto.randomUUID();
      try {
        for (const [index, image] of images.entries()) {
          if (uploaded.current.has(image)) continue;
          setStatus(`Uploading image ${index + 1} of ${images.length}…`);
          uploaded.current.set(image, await uploadPostImage(image));
        }
        setStatus('Publishing…');
        const post = await publishPost({ requestId: requestId.current, roomId, title: title.trim(),
          body: body.trim(), images: images.map(image => uploaded.current.get(image)), poll });
        close();
        onPosted(post);
      } finally { setStatus(''); }
    }, cause => {
      if (cause.photoMessage) return cause.photoMessage;
      if (cause.code === 'P0002') {
        uploaded.current.clear();
        return 'An image upload expired. Try publishing again to refresh it.';
      }
      if (cause.code === '42501') return 'You no longer have permission to publish in this room.';
      if (poll && cause.code === '22023') return 'Check the question, duration and answers. Each answer must be different.';
      return 'Couldn’t publish your post. Your draft is still here. Try again.';
    });
  }

  return <Modal title="New post" close={close} busy={pending}>
    <form className="dialog-form post-compose" onSubmit={submit} aria-busy={pending || preparing}>
      {space ? <p>Posting in <strong>{space.name}</strong></p> : <label>Post to<select value={roomId} disabled={pending} onChange={event => setRoomId(event.target.value)}>
        {rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
      </select></label>}
      <label>Title (optional)
        <input autoFocus maxLength={120} value={title} disabled={pending} onChange={event => setTitle(event.target.value)} />
        <small>{title.length} / 120</small>
      </label>
      <label>{poll ? 'Question' : 'Post'}
        <textarea required rows={5} maxLength={2000} value={body} disabled={pending} onChange={event => setBody(event.target.value)} />
        <small>{body.length} / 2,000</small>
      </label>
      <button type="button" className="text-button" aria-pressed={Boolean(poll)} disabled={pending}
        onClick={() => setPoll(current => current ? null : newPoll())}>{poll ? 'Remove poll' : 'Add a poll'}</button>
      {poll && <PollFields poll={poll} change={setPoll} disabled={pending} />}
      <PostImagePicker images={images} onChange={setImages} pending={pending} preparing={preparing} setPreparing={setPreparing} />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={pending || preparing || !body.trim()}>{status || 'Publish post'}</button>
      {status && <span className="sr-only" role="status">{status}</span>}
    </form>
  </Modal>;
}

function EntryControls({ entry, table, userId, profile, onDelete, onReport }) {
  const [confirming, setConfirming] = useState(false);
  const { run, pending, error } = useAction();
  const own = profile && entry.author_id === userId;
  if (!own && (!supabase || !profile)) return null;
  const kind = kinds[table];

  return (
    <div className="entry-controls">
      {own ? (
        confirming ? (
          <>
            <button type="button" className="text-button danger" disabled={pending} onClick={() => run(async () => {
              await deleteEntry(table, entry.id);
              await onDelete();
              setConfirming(false);
            })}>Delete {kind}</button>
            <button type="button" className="text-button" disabled={pending} onClick={() => setConfirming(false)}>Cancel</button>
          </>
        ) : (
          <button type="button" className="icon-button" aria-label={`Delete ${kind}`} onClick={() => setConfirming(true)}><Trash2 size={15} /></button>
        )
      ) : (
        <button type="button" className="icon-button" aria-label={`Report ${kind}`} onClick={() => onReport({ kind, id: entry.id })}><Flag size={15} /></button>
      )}
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  );
}

function Author({ entry, onMember }) {
  const name = entry.profile?.name || 'Member';
  return (
    <div className="author">
      <button type="button" className="author-avatar-button" disabled={!onMember || !entry.author_id}
        aria-haspopup="dialog" onClick={event => onMember(entry.author_id, event.currentTarget)} aria-label={`View ${name}'s profile`}>
        <Avatar name={name} userId={entry.author_id} path={entry.profile?.avatar_path} />
      </button>
      <div>
        <button type="button" className="author-name-button" disabled={!onMember || !entry.author_id}
          aria-haspopup="dialog" onClick={event => onMember(entry.author_id, event.currentTarget)}><strong>{name}</strong></button>
        <AmbassadorBadge appointment={entry.profile?.ambassadors} /><StudentBadge verification={entry.profile?.student_verifications} />
        <MemberBadges badges={entry.badges} achievementsOnly />
        <small>
          {entry.profile?.username && <span>@{entry.profile.username} · </span>}
          {entry.profile?.country && <span>{entry.profile.country} · </span>}
          {entry.created_at && <time dateTime={entry.created_at}>{timestamp.format(new Date(entry.created_at))}</time>}
          {entry.edited_at && <span> · Edited</span>}
        </small>
      </div>
    </div>
  );
}

function EntryForm({ table, fields, profile, requireProfile, onSent, label, focus = false }) {
  const [body, setBody] = useState('');
  const { run, pending, error } = useAction();

  return (
    <form className="entry-form" onSubmit={event => {
      event.preventDefault();
      if (!body.trim()) return;
      if (!profile) return requireProfile();
      run(async () => {
        await addEntry(table, { ...fields, body: body.trim() }, profile);
        setBody('');
        await onSent();
      });
    }}>
      <div className="entry-input">
        <textarea autoFocus={focus} aria-label={label} placeholder={label} rows={2} maxLength={1000} value={body} onChange={event => setBody(event.target.value)} />
        <button className="primary" aria-label="Send" disabled={pending || !body.trim()}><Send size={17} /></button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

const replyPageSize = 20;

function ReplyComposer({ postId, parentId, entry, label, focus, profile, requireProfile, onSent, cancel, confirm }) {
  const [body, setBody] = useState(entry?.body ?? '');
  const [images, setImages] = useState(entry?.reply_images ?? []);
  const [expectedEdit] = useState(entry?.edited_at);
  const [preparing, setPreparing] = useState(false);
  const [status, setStatus] = useState('');
  const uploaded = useRef(new Map());
  const requestId = useRef(null);
  const { run, pending, error } = useAction();
  const disabled = pending || preparing;
  const canSend = Boolean(body.trim() || images.length);

  function submit(event) {
    event.preventDefault();
    if (!canSend || disabled) return;
    if (!profile) return requireProfile();
    run(async () => {
      if (!entry) requestId.current ??= crypto.randomUUID();
      try {
        for (const [index, image] of images.entries()) {
          if (image.id || uploaded.current.has(image)) continue;
          setStatus(`Uploading image ${index + 1} of ${images.length}…`);
          uploaded.current.set(image, await uploadPostImage(image));
        }
        setStatus(entry ? 'Saving edit…' : 'Sending reply…');
        await saveReply({ postId, parentId, body: body.trim(), images: images.map(image => image.id ?? uploaded.current.get(image)),
          requestId: requestId.current, replyId: entry?.id, expectedEdit });
        requestId.current = null;
        uploaded.current.clear();
        setBody('');
        setImages([]);
        confirm(entry ? 'Reply updated' : 'Reply sent');
        await onSent();
      } finally { setStatus(''); }
    }, cause => {
      if (cause.photoMessage) return cause.photoMessage;
      if (cause.code === 'P0002') {
        uploaded.current.clear();
        return 'An upload expired. Try again to upload your selected images.';
      }
      if (cause.code === '42501') return 'This discussion or reply is no longer available to you.';
      if (cause.code === '40001') return 'This reply changed while you were editing. Copy your text before reopening the editor.';
      return 'Couldn’t save your reply. Your draft is still here. Try again.';
    });
  }

  return <form className={`entry-form reply-composer${entry ? ' reply-edit' : ''}`} onSubmit={submit} aria-busy={disabled}>
    <textarea autoFocus={focus} aria-label={label} placeholder={label} rows={entry ? 3 : 2} maxLength={1000}
      value={body} disabled={pending} onChange={event => setBody(event.target.value)} />
    <PostImagePicker reply images={images} onChange={setImages} pending={pending} preparing={preparing} setPreparing={setPreparing} />
    <div className="reply-actions">
      <button className="primary" disabled={disabled || !canSend}>{entry ? 'Save edit' : <><Send size={16} /> Send reply</>}</button>
      {cancel && <button type="button" className="text-button" disabled={disabled} onClick={cancel}>Cancel</button>}
    </div>
    {status && <small role="status">{status}</small>}
    {error && <p className="error" role="alert">{error}</p>}
  </form>;
}

function ReplyCard({ entry, postId, newest, refresh, onChanged, ...actions }) {
  const [expanded, setExpanded] = useState(false);
  const [replying, setReplying] = useState(false);
  const [branchRevision, setBranchRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const toggle = () => { setExpanded(!expanded); setReplying(false); };

  return <article className="short-entry">
    <div className="entry-head"><Author entry={entry} onMember={actions.openMember} /><EntryControls entry={entry} table="replies" onDelete={() => refresh(-1)} {...actions} /></div>
    {editing ? <ReplyComposer entry={entry} postId={postId} focus label="Edit reply" {...actions}
      cancel={() => setEditing(false)} onSent={async () => { setEditing(false); await refresh(); }} /> : <>
      {entry.body && <p>{entry.body}</p>}
      <PostImages images={entry.reply_images} />
    </>}
    <div className="reply-actions">
      <button className="text-button" aria-expanded={replying} onClick={() => {
        if (!actions.profile) return actions.requireProfile();
        setReplying(!replying);
      }}>{replying ? 'Cancel reply' : 'Reply'}</button>
      {actions.userId === entry.author_id && !editing && <button className="text-button" onClick={() => setEditing(true)}>Edit</button>}
      {(entry.has_children || expanded) && <button className="text-button" onClick={toggle} aria-expanded={expanded}>{expanded ? 'Hide replies' : 'Show replies'}</button>}
    </div>
    {replying && <ReplyComposer postId={postId} parentId={entry.id}
      label={entry.profile?.username ? `Reply to @${entry.profile.username}` : 'Reply to this comment'} focus {...actions}
      onSent={async () => { setReplying(false); setExpanded(true); setBranchRevision(value => value + 1); await refresh(1); }} />}
    <Disclosure open={expanded}>
      <ReplyBranch key={branchRevision} postId={postId} parentId={entry.id} newest={newest} onChanged={onChanged} {...actions} />
    </Disclosure>
  </article>;
}

function ReplyBranch({ postId, parentId = null, newest, onChanged, ...actions }) {
  const [page, setPage] = useState(0);
  const load = useCallback(() => getReplies(postId, parentId, newest, page), [postId, parentId, newest, page]);
  const resource = useResource(load);
  const refresh = async (delta = 0) => { onChanged(delta); await resource.refresh(); };

  return <div className={parentId ? 'reply-branch' : undefined}>
    <Status resource={resource} />
    {resource.items?.slice(0, replyPageSize).map(entry => <ReplyCard key={entry.id} entry={entry} postId={postId}
      newest={newest} refresh={refresh} onChanged={onChanged} {...actions} />)}
    {(page > 0 || resource.items?.length > replyPageSize) && <nav className="pagination" aria-label="Reply pages">
      <button className="text-button" disabled={!page} onClick={() => setPage(value => value - 1)}>Previous</button>
      <span>Page {page + 1}</span>
      <button className="text-button" disabled={!(resource.items?.length > replyPageSize)} onClick={() => setPage(value => value + 1)}>Next</button>
    </nav>}
    {!parentId && <ReplyComposer postId={postId} label="Write a reply" onSent={() => refresh(1)} {...actions} />}
  </div>;
}

function Replies({ post, onReplyChange, ...actions }) {
  const [newest, setNewest] = useState(false);
  return <section className="replies" aria-label="Replies">
    <div className="reply-toolbar">
      <label>Sort replies <select value={newest ? 'newest' : 'oldest'} onChange={event => setNewest(event.target.value === 'newest')}>
        <option value="oldest">Oldest</option><option value="newest">Newest</option>
      </select></label>
    </div>
    <ReplyBranch key={String(newest)} postId={post.id} newest={newest} onChanged={onReplyChange} {...actions} />
  </section>;
}

function Post({ post, refresh, update, onRoom, campus, studyGroup, initiallyExpanded = false, canSave, savedFeed, ...actions }) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [confirmHide, setConfirmHide] = useState(false);
  const postElement = useRef(null);
  const [likedHere, setLikedHere] = useState(false);
  const fresh = actions.confirmation?.id === post.id;
  const repliesId = useId();
  const updatePoll = useCallback(poll => update(post.id, current => ({ ...current, poll })), [post.id, update]);
  useEffect(() => {
    if (initiallyExpanded) postElement.current?.scrollIntoView({ block: 'nearest' });
  }, [initiallyExpanded]);
  const { run, pending, error } = useAction();

  function moderate(action) {
    run(async () => {
      await moderateStudyPost(studyGroup.id, post.id, action);
      setConfirmHide(false);
      await refresh();
    }, 'Couldn’t update this discussion. Try again.');
  }

  return (
    <article className="post" ref={postElement} data-published={fresh || undefined}>
      <div className="entry-head">
        <Author entry={post} onMember={actions.openMember} />
        {(campus || studyGroup) ? (post.campus_pinned_at && <span className="campus-pinned-label"><Pin size={14} aria-hidden="true" /> {studyGroup ? 'Pinned discussion' : 'Announcement'}</span>)
          : <button className="room-tag" onClick={() => onRoom(post.room_id)}><Hash size={14} />{roomById[post.room_id]?.name ?? 'Campus'}</button>}
      </div>
      {post.title && <h3 className="post-title">{post.title}</h3>}
      <p className="post-body">{studyGroup ? <StudyResourceText body={post.body} /> : post.body}</p>
      <PostImages images={post.post_images} />
      {post.poll && <PostPoll postId={post.id} poll={post.poll} onUpdate={updatePoll} />}
      <div className="post-actions">
        <button className={post.liked && likedHere ? 'like-confirmed' : ''} onAnimationEnd={() => setLikedHere(false)} aria-pressed={post.liked} aria-label={`${post.liked ? 'Remove like' : post.author_id === actions.userId ? 'Likes on your post' : 'Like post'} · ${post.reactionCount || 0} ${post.reactionCount === 1 ? 'like' : 'likes'}`}
          disabled={pending || (!post.liked && post.author_id === actions.userId)} onClick={() => {
          if (!actions.profile) return actions.requireProfile();
          run(async () => {
            await setReaction(post, actions.userId);
            setLikedHere(!post.liked);
            update(post.id, current => ({
              ...current, liked: !post.liked,
              reactionCount: Math.max(0, current.reactionCount + Number(!post.liked) - Number(current.liked)),
            }));
          });
        }}><Heart size={17} fill={post.liked ? 'currentColor' : 'none'} />{post.reactionCount || 'Like'}</button>
        <button aria-expanded={expanded} aria-controls={repliesId} onClick={() => setExpanded(value => !value)}><MessageCircle size={17} />{post.replyCount ? `${post.replyCount} ${post.replyCount === 1 ? 'reply' : 'replies'}` : 'Reply'}</button>
        {canSave && <button type="button" className="post-save" aria-pressed={post.saved} aria-label={post.saved ? 'Remove saved post' : 'Save post'} disabled={pending} onClick={() => run(async () => {
          await setPostBookmark(post.id, !post.saved);
          actions.confirm(post.saved ? 'Removed from saved posts' : 'Post saved');
          if (savedFeed) await refresh();
          else update(post.id, current => ({ ...current, saved: !post.saved }));
        }, 'Couldn’t update your saved posts. Try again.')}><Bookmark size={17} fill={post.saved ? 'currentColor' : 'none'} />{post.saved ? 'Saved' : 'Save'}</button>}
        {campus?.can_manage && <button type="button" disabled={pending} onClick={() => run(async () => {
          await campusApi.pin(campus.room_id, post);
          await refresh();
        }, 'Couldn’t update this announcement. Try again.')}><Pin size={17} aria-hidden="true" />{post.campus_pinned_at ? 'Unpin announcement' : 'Pin as announcement'}</button>}
        {studyGroup?.can_manage && <>
          <button type="button" disabled={pending} onClick={() => moderate(post.campus_pinned_at ? 'unpin' : 'pin')}><Pin size={17} />{post.campus_pinned_at ? 'Unpin discussion' : 'Pin discussion'}</button>
          <button type="button" disabled={pending} aria-expanded={confirmHide} onClick={() => setConfirmHide(value => !value)}>Hide discussion</button>
        </>}
        {roomById[post.room_id] && <ShareDiscussion post={post} />}
        {actions.admin && !campus && !studyGroup && roomById[post.room_id] && <button type="button"
          disabled={pending} onClick={() => run(() => actions.featureWorldQuestion(post.id), 'Couldn’t feature this discussion. Try again.')}>
          <Globe2 size={17} aria-hidden="true" /> Feature in Ask the World
        </button>}
        <EntryControls entry={post} table="posts" onDelete={refresh} {...actions} />
      </div>
      {confirmHide && <div className="dialog-actions">
        <span>This discussion will be hidden from the group.</span>
        <button type="button" className="text-button danger" disabled={pending} onClick={() => moderate('hide')}>Confirm hide</button>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      <Disclosure id={repliesId} open={expanded}><Replies post={post} onReplyChange={delta => {
        if (delta) update(post.id, current => ({ ...current, replyCount: Math.max(0, current.replyCount + delta) }));
      }} {...actions} /></Disclosure>
    </article>
  );
}

function Feed({ roomId, member, onRoom, postId, markRoomRead, memberships, canSave, campus, studyGroup, initialSort = 'latest', ...actions }) {
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState([]);
  const [filter, setFilter] = useState('recent');
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const [searchRoom, setSearchRoom] = useState('');
  const [searchSort, setSearchSort] = useState('relevance');
  const [feedSort, setFeedSort] = useState(initialSort);
  const searching = Boolean(term && !postId);
  const cursor = cursors[page - 1];
  function resetPage() {
    setPage(0);
    setCursors([]);
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(query.trim());
      resetPage();
    }, query.trim() ? 300 : 0);
    return () => clearTimeout(timer);
  }, [query]);
  const savedFeed = filter === 'saved';
  const joinedFeed = filter === 'joined';
  const scopedFeed = Boolean(campus || studyGroup);
  const load = useCallback(signal => {
    if (!member) return Promise.resolve([]);
    return getFeedPage(roomId || (searching ? searchRoom : '') || null, {
      term, filter, sort: searching ? searchSort : feedSort, page, postId, cursor, signal,
    });
  }, [member, roomId, postId, page, searching, searchRoom, term, filter, searchSort, feedSort, cursor]);
  const resource = useResource(load);
  useRoomReadMarker(!query && !postId && !scopedFeed && !page && feedSort === 'latest' ? roomId : null, 'posts',
    resource.error ? null : resource.items?.[0]?.id, markRoomRead);
  const pageSize = postId ? null : postFeedPageSize;
  const posts = pageSize ? resource.items?.slice(0, pageSize) : resource.items;
  const update = useCallback((id, transform) => resource.update(items =>
    items.map(post => post.id === id ? transform(post) : post)), [resource.update]);

  function nextPage() {
    if (feedSort === 'latest' && !searching && !scopedFeed && posts?.length) {
      const { id, created_at } = posts.at(-1);
      setCursors(previous => [...previous.slice(0, page), { id, created_at }]);
    }
    setPage(value => value + 1);
  }

  if (!member) return <div className="signin-state"><h3>Join the conversation</h3><p>Sign in to read posts, ask a question, or share something with other students.</p><button className="primary" onClick={actions.requireProfile}>Sign in or create an account <ArrowRight size={15} /></button></div>;

  const emptyMessage = postId ? 'This post is no longer available.'
    : term ? 'No posts match your search. Try a shorter word or a different room.'
    : feedSort !== 'latest' ? 'No posts with enough activity yet. Try Latest.'
    : savedFeed ? (page ? 'No saved posts on this page.' : 'No saved posts yet.')
    : joinedFeed ? (memberships?.items?.length ? 'No posts in your joined rooms yet.' : 'Join a room to see its posts here.')
    : roomId ? 'No discussions here yet. Start one with New post.' : 'No discussions yet. Ask the community a question with New post.';

  return (
    <div className="feed" aria-busy={!resource.items && !resource.error}>
      {!postId && <div className="feed-tools">
      {canSave && !roomId && <nav className="view-switch personal-feed-switch" aria-label="Post filters">
        {feedFilters.map(([value, label]) => <button key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); resetPage(); }}>{label}</button>)}
      </nav>}
      <div className="post-search" role="search" aria-label="Post search">
        <label className="post-search-input"><Search size={17} aria-hidden="true" />
          <input type="search" aria-label="Search posts" placeholder="Search posts" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        {query.trim() && <>
          {!roomId && <select aria-label="Filter search by room" value={searchRoom} onChange={event => { setSearchRoom(event.target.value); resetPage(); }}>
            <option value="">All rooms</option>
            {rooms.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
          </select>}
          <select aria-label="Sort search results" value={searchSort} onChange={event => { setSearchSort(event.target.value); resetPage(); }}>
            <option value="relevance">Relevance</option>
            <option value="latest">Recency</option>
          </select>
        </>}
      </div>
      {!query.trim() && <nav className="view-switch post-sort" aria-label="Sort posts">
        {feedOrders.map(([value, label]) => <button key={value} aria-pressed={feedSort === value} onClick={() => { setFeedSort(value); resetPage(); }}>{label}</button>)}
      </nav>}
      </div>}
      <Status resource={resource} loading={searching ? 'Searching posts…' : 'Loading posts…'} />
      {postId && <button className="text-button" onClick={() => onRoom(roomId, 'posts')}>All posts in this room</button>}
      {posts?.length === 0 && <p className="state" role="status">{emptyMessage}</p>}
      {posts?.map(post => <Post key={post.id} post={post} refresh={resource.refresh} onRoom={onRoom} campus={campus} studyGroup={studyGroup} initiallyExpanded={Boolean(postId)}
        canSave={canSave} savedFeed={savedFeed} update={update} {...actions} />)}
      {pageSize && (page > 0 || resource.items?.length > pageSize) && <nav className="pagination" aria-label="Post pages">
        <button className="text-button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button>
        <span>Page {page + 1}</span>
        <button className="text-button" disabled={!(resource.items?.length > pageSize)} onClick={nextPage}>Next</button>
      </nav>}
    </div>
  );
}

function RoomMembership({ roomId, memberships }) {
  const { run, pending, error } = useAction();
  const joined = memberships.items?.includes(roomId);
  return <div className="room-membership">
    {memberships.error ? <button className="text-button" onClick={memberships.refresh}>Retry loading your membership</button>
      : <button type="button" className="text-button" disabled={pending || joined === undefined} onClick={() => run(async () => {
        await setRoomMembership(roomId, !joined);
        await memberships.refresh();
      }, 'Couldn’t update your membership. Try again.')}>{joined ? 'Leave room' : 'Join room'}</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

function Chat({ roomId, member, markRoomRead, ...actions }) {
  const load = useCallback(() => member ? getMessages(roomId) : Promise.resolve([]), [member, roomId]);
  const resource = useResource(load);
  const { refresh } = resource;
  const log = useRef(null);
  useRoomReadMarker(roomId, 'chat', resource.error ? null : resource.items?.at(-1)?.id, markRoomRead);

  useEffect(() => {
    if (!supabase || !member) return;
    const channel = supabase.channel(`room:${roomId}:${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` }, refresh)
      .subscribe(status => { if (status === 'SUBSCRIBED') refresh(); });
    const timer = window.setInterval(refresh, 20_000);
    return () => {
      window.clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [member, roomId, refresh]);

  const latestId = resource.items?.at(-1)?.id;
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [latestId]);

  if (!member) return <div className="signin-state"><h3>Come in and say hello</h3><p>This chat is for registered students. Sign in to read messages and join in.</p><button className="primary" onClick={actions.requireProfile}>Sign in or create an account <ArrowRight size={15} /></button></div>;

  return (
    <div className="chat">
      <div className="chat-log" ref={log} role="log" aria-label="Room messages" tabIndex={0}>
        <Status resource={resource} />
        {resource.items?.length === 0 && <p className="state">No messages yet. Say hello.</p>}
        {resource.items?.map(entry => (
          <article className="short-entry" key={entry.id}>
            <div className="entry-head"><Author entry={entry} onMember={actions.openMember} /><EntryControls entry={entry} table="messages" onDelete={refresh} {...actions} /></div>
            <p>{entry.body}</p>
          </article>
        ))}
      </div>
      <EntryForm table="messages" fields={{ room_id: roomId }} label="Write a message" onSent={refresh} {...actions} />
    </div>
  );
}

function ReportForm({ report, onSent }) {
  const [reason, setReason] = useState('');
  const { run, pending, error } = useAction();

  return (
    <form className="dialog-form" onSubmit={event => {
      event.preventDefault();
      if (reason.trim()) run(async () => {
        await reportEntry(report.kind, report.id, reason.trim());
        onSent();
      });
    }}>
      <p>Describe the concern. Leave out identity documents and unrelated personal information.</p>
      <label>What happened?<textarea required maxLength={500} rows={4} value={reason} onChange={event => setReason(event.target.value)} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={pending || !reason.trim()}>Send report</button>
    </form>
  );
}

function App() {
  const [sessionUser, setSessionUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState(false);
  const [registrationState, setRegistrationState] = useState(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileRetry, setProfileRetry] = useState(0);
  const [route, setRoute] = useState(() => currentRoute(window.location));
  const { roomId, view, groupId = null, conversationId = null, postId = null, countryCode = null, cityId = null, schoolName = null,
    editProfile = false, editDetails = false, showRecommendations = false, institutionId = null, sort = null,
    settingsSection = 'appearance' } = route;
  const [recovery, setRecovery] = useState(false);
  const [invitation, setInvitation] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [authNotice, setAuthNotice] = useState('');
  const [mobile, setMobile] = useState(false);
  const mobileMenu = useRef(null);
  const closeMenu = useRef(null);
  const settingsButton = useRef(null);
  const [modal, setModal] = useState(null);
  const [preview, setPreview] = useState(null);
  const [notice, setNotice] = useState('');
  const [confirmation, confirm] = useConfirmation();
  const [revision, setRevision] = useState(0);
  const [worldQuestionRevision, setWorldQuestionRevision] = useState(0);
  const [admin, setAdmin] = useState(null);
  const [roleError, setRoleError] = useState(false);
  const [roleRetry, setRoleRetry] = useState(0);
  const userId = sessionUser?.id;
  const memberPreview = preview?.viewer === userId ? preview?.id : null;
  useEffect(() => { setPreview(null); }, [userId, route]);
  const registration = registrationState?.userId === userId ? registrationState?.status : null;
  const member = Boolean(userId && registration?.complete);
  // Keep the public masthead in place while an existing session resolves.
  // The feed still requires a completed registration and its own RLS checks.
  const checkingHome = !roomId && view === 'posts' && userId && !registration && !profileError;
  const needsOnboarding = registration?.required && !registration.complete;
  const room = roomById[roomId];
  const helpView = isHelpView(view);
  const specialView = helpView || ['ambassadors', 'admin', 'messages', 'members', 'verification', 'globe', 'campus', 'welcome', 'study-groups', 'settings'].includes(view);
  const activityUserId = sessionUser?.email_confirmed_at && !sessionUser.is_anonymous ? userId : null;
  const canMessage = Boolean(member && sessionUser?.email_confirmed_at && profile);
  const needsMemberships = !specialView || view === 'welcome';
  const loadMemberships = useCallback(() => canMessage && needsMemberships ? getRoomMemberships() : Promise.resolve([]), [canMessage, needsMemberships, userId]);
  const memberships = useResource(loadMemberships);
  const inbox = useMessaging(canMessage ? userId : null);
  const notifications = useNotifications(canMessage ? userId : null);
  const roomUnread = (id, tab) => notifications.rooms.filter(item => item.room_id === id && (!tab || item.view === tab)).reduce((sum, item) => sum + Number(item.unread_count), 0);

  useEffect(() => {
    if (!activityUserId || !supabase) return;
    const controller = new AbortController();
    let recordedDay;
    let pending = false;
    async function recordVisit() {
      const day = new Date().toISOString().slice(0, 10);
      if (document.hidden || pending || recordedDay === day) return;
      pending = true;
      try {
        const { error } = await supabase.rpc('record_member_activity').abortSignal(controller.signal);
        if (!error) recordedDay = day;
      } catch { /* Retry on the next visit or when connectivity returns. */ }
      finally { pending = false; }
    }
    recordVisit();
    window.addEventListener('focus', recordVisit);
    window.addEventListener('online', recordVisit);
    document.addEventListener('visibilitychange', recordVisit);
    return () => {
      controller.abort();
      window.removeEventListener('focus', recordVisit);
      window.removeEventListener('online', recordVisit);
      document.removeEventListener('visibilitychange', recordVisit);
    };
  }, [activityUserId]);

  useEffect(() => {
    let active = true;
    setAdmin(null); setRoleError(false);
    const refresh = () => { if (member) getAdminStatus().then(value => { if (active) { setAdmin(value); setRoleError(false); } }).catch(() => { if (active) { setAdmin(null); setRoleError(true); } }); };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, [member, userId, roleRetry]);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const callbackUrl = new URL(location.href);
    let authStorage;
    try { authStorage = window.sessionStorage; } catch { /* Continue without storage. */ }
    setInvitation(readInvitation(callbackUrl.search, authStorage));
    const arrivingByInvite = invitationCode(callbackUrl.searchParams.get('invite'));
    if (callbackUrl.searchParams.has('invite')) {
      callbackUrl.searchParams.delete('invite');
      history.replaceState(null, '', callbackUrl);
    }
    initialAuthSession(supabase.auth).then(({ data, error }) => {
      if (!active) return;
      const failure = authCallbackFailure(callbackUrl, error, data.session);
      if (failure) {
        setAuthNotice(failure.message);
        setRecovery(false);
        setAuthMode(failure.mode);
        setModal('auth');
        history.replaceState(null, '', cleanAuthCallbackUrl(callbackUrl));
      } else if (!data.session && arrivingByInvite) {
        setAuthMode('signup');
        setModal('auth');
      } else if (data.session && callbackUrl.searchParams.get('auth') === 'google') {
        history.replaceState(null, '', cleanAuthCallbackUrl(callbackUrl));
      }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSessionUser(session?.user ?? null);
      if (event === 'PASSWORD_RECOVERY' || (session && new URLSearchParams(location.search).get('reset') === '1' && !authCallbackFailure(callbackUrl, null, session))) { setRecovery(true); setModal('auth'); }
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    let active = true;
    setProfile(null);
    setRegistrationState(null);
    setProfileError(false);
    setProfileLoading(Boolean(userId));
    if (userId) {
      Promise.all([getProfile(userId), getRegistrationStatus()]).then(([next, status]) => {
        if (!active) return;
        if (!status) throw new Error('Registration status is unavailable');
        setRegistrationState({ userId, status });
        setProfile(next);
        if ((!next || !status.complete) && !isHelpView(currentRoute(window.location).view)) setModal('auth');
      })
        .catch(() => { if (active) setProfileError(true); })
        .finally(() => { if (active) setProfileLoading(false); });
    }
    return () => { active = false; };
  }, [userId, profileRetry]);

  function navigate(nextRoom, nextView = 'posts', nextConversation = null, nextPost = null, nextCountry = null, place) {
    const studyGroupId = studyGroupIdFromRoom(nextRoom);
    const campusId = campusIdFromRoom(nextRoom);
    if (studyGroupId) {
      nextRoom = null;
      nextView = 'study-groups';
      place = { groupId: studyGroupId };
    } else if (campusId) {
      nextRoom = null;
      nextView = 'campus';
      place = { institutionId: campusId };
    }
    const destination = new URL(roomUrl(nextRoom, nextView, window.location, import.meta.env.VITE_ROOM_SUBDOMAINS === 'true', nextConversation, nextPost, nextCountry, place));
    if (destination.origin !== window.location.origin) { window.location.assign(destination.href); return; }
    window.history.pushState(nextView === 'settings' ? { interoomSettingsReturn: true } : null, '', destination.href);
    setRoute({ ...currentRoute(destination), roomId: nextRoom, view: nextView });
    setMobile(false);
    if (['globe', 'campus', 'welcome', 'study-groups', 'settings'].includes(nextView) || nextCountry || place?.editProfile || place?.editDetails || place?.showRecommendations) window.scrollTo(0, 0);
  }

  function openSettings(section = 'appearance') {
    if (view !== 'settings') return navigate(null, 'settings', null, null, null, { settingsSection: section });
    const url = roomUrl(null, 'settings', window.location, false, null, null, null, { settingsSection: section });
    window.history.replaceState(window.history.state, '', url);
    setRoute(currentRoute(window.location));
  }

  function closeSettings() {
    if (window.history.state?.interoomSettingsReturn) window.history.back();
    else navigate(null);
    settingsButton.current?.focus();
  }

  function updateCampusSharing(institutionId, share) {
    setRegistrationState(current => current?.userId === userId && current.status?.institution?.id === institutionId
      ? { ...current, status: { ...current.status, institution: { ...current.status.institution, share_campus: share } } }
      : current);
  }

  function openStudyGroup(id) { navigate(null, 'study-groups', null, null, null, { groupId: id }); }

  function openCampus(id) { navigate(null, 'campus', null, null, null, { institutionId: id }); }

  function forgetInvitation() {
    try { clearInvitation(window.sessionStorage); } catch { /* Continue without storage. */ }
    setInvitation(null);
  }

  function handleProfileSaved(next, status) {
    if (status) setRegistrationState({ userId, status });
    setAuthNotice('');
    setProfile(next);
    if (recovery) setNotice('Password updated. You’re signed in.');
    setRecovery(false);
    setAuthMode('login');
    const url = new URL(location.href);
    url.searchParams.delete('reset');
    url.searchParams.delete('code');
    history.replaceState(null, '', url.pathname + url.search);
    setModal(recovery && needsOnboarding ? 'auth' : null);
    if (needsOnboarding && status?.complete) {
      forgetInvitation();
      navigate(null, 'welcome');
    }
  }

  function changeGlobePlace(code, city, school) {
    const url = roomUrl(null, 'globe', window.location, false, null, null, code, { cityId: city, schoolName: school });
    if (url === window.location.href) return;
    window.history.pushState(null, '', url);
    setRoute(currentRoute(window.location));
  }

  function clearRouteParams(params) {
    const url = new URL(window.location.href);
    for (const param of params) url.searchParams.delete(param);
    window.history.replaceState(null, '', url.href);
    setRoute(currentRoute(url));
  }

  useEffect(() => {
    const update = () => setRoute(currentRoute(window.location));
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);

  useEffect(() => {
    if (!mobile) return;
    const narrow = window.matchMedia('(max-width: 900px)');
    closeMenu.current?.focus();
    const dismiss = event => {
      if (event.key === 'Escape') setMobile(false);
    };
    const resize = event => { if (!event.matches) setMobile(false); };
    window.addEventListener('keydown', dismiss);
    narrow.addEventListener('change', resize);
    return () => {
      window.removeEventListener('keydown', dismiss);
      narrow.removeEventListener('change', resize);
      mobileMenu.current?.focus();
    };
  }, [mobile]);

  function requireProfile() {
    if (profileError) {
      setProfileRetry(value => value + 1);
      return;
    }
    if (!profileLoading) setModal('auth');
  }

  async function signOut() {
    if (supabase) {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    }
    setModal(null);
    setNotice('');
  }

  function openMember(id, anchor, onChanged) {
    if (canMessage && id) setPreview({ id, anchor, onChanged, viewer: userId });
  }
  async function featureWorldQuestion(postId) {
    await worldQuestionApi.feature(postId);
    setWorldQuestionRevision(current => current + 1);
    confirm(postId ? 'Discussion featured in Ask the World.' : 'Featured discussion removed.');
  }
  const actions = { profile: member ? profile : null, userId, requireProfile, onReport: setModal,
    openMember, confirm, confirmation, admin: Boolean(admin), featureWorldQuestion };
  const accountName = needsOnboarding ? 'Finish registration' : profile?.name || (userId ? 'Set up profile' : 'Sign in');

  return (
    <AvatarProvider key={userId || 'guest'}><div className="app">
      <a className="skip-link" href="#main-content" tabIndex={mobile ? -1 : undefined}>Skip to main content</a>
      {mobile && <div className="mobile-backdrop" aria-hidden="true" onClick={() => setMobile(false)} />}
      <aside id="community-navigation" className={`sidebar ${mobile ? 'sidebar-open' : ''}`} aria-label="Community navigation">
        {mobile && <button type="button" className="icon-button mobile-close" ref={closeMenu} aria-label="Close navigation" onClick={() => setMobile(false)}><X size={21} /></button>}
        <button className="brand" onClick={() => navigate(null)}><span className="brand-icon"><Globe2 size={25} /></span>interoom</button>
        <p className="sidebar-caption">A community for international students.</p>
        <nav>
          <button className={!room && !specialView ? 'current' : ''} aria-current={!room && !specialView ? 'page' : undefined} onClick={() => navigate(null)}><Compass size={18} /> All conversations</button>
          <button className={view === 'messages' ? 'current' : ''} aria-current={view === 'messages' ? 'page' : undefined} onClick={() => navigate(null, 'messages')}><MessageCircle size={18} /> Messages <UnreadBadge count={inbox.unread_count} /></button>
          <button className={view === 'members' ? 'current' : ''} aria-current={view === 'members' ? 'page' : undefined} onClick={() => navigate(null, 'members')}><Users size={18} /> Members</button>
          <button className={view === 'globe' ? 'current' : ''} aria-current={view === 'globe' ? 'page' : undefined} onClick={() => navigate(null, 'globe')}><Globe2 size={18} /> Student Globe</button>
          <button className={view === 'campus' ? 'current' : ''} aria-current={view === 'campus' ? 'page' : undefined} onClick={() => openCampus(null)}><School size={18} /> Interoom Campus</button>
          <button className={view === 'ambassadors' ? 'current' : ''} aria-current={view === 'ambassadors' ? 'page' : undefined} onClick={() => navigate(null, 'ambassadors')}><GraduationCap size={18} /> Ambassadors</button>
          <button className={view === 'verification' ? 'current' : ''} aria-current={view === 'verification' ? 'page' : undefined} onClick={() => navigate(null, 'verification')}><ShieldCheck size={18} /> Student verification</button>
          {admin && <button className={view === 'admin' ? 'current' : ''} aria-current={view === 'admin' ? 'page' : undefined} onClick={() => navigate(null, 'admin')}><ShieldCheck size={18} /> Admin panel</button>}
          <p className="nav-label">Rooms</p>
          <button className={view === 'study-groups' ? 'current' : ''} aria-current={view === 'study-groups' ? 'page' : undefined}
            onClick={() => openStudyGroup(null)}><BookOpen size={17} /> Study groups</button>
          {rooms.map(item => (
            <button key={item.id} className={roomId === item.id ? 'current' : ''} aria-current={roomId === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}>
              <Hash size={17} />{item.name}<UnreadBadge count={roomUnread(item.id)} label="unread room updates" />
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom"><button className="sidebar-chat" onClick={() => navigate('general', 'chat')}><MessageCircle size={18} /> General chat <ArrowUpRight size={15} /></button><p className="sidebar-note">Different schools. A shared room.</p></div>
      </aside>

      <div className="main" inert={mobile}>
        <header className="topbar">
          <button className="icon-button mobile-menu" ref={mobileMenu} aria-label="Open navigation" aria-expanded={mobile} aria-controls="community-navigation" onClick={() => setMobile(!mobile)}><Menu size={23} /></button>
          <span className="topbar-label">The student community</span>
          <button className="mobile-brand" onClick={() => navigate(null)}>interoom</button>
          {admin && <span className="admin-label">Admin</span>}
          <div className="topbar-actions">
            {member && <button className="icon-button" aria-label={`Messages${inbox.unread_count ? `, ${inbox.unread_count} unread` : ''}`} onClick={() => navigate(null, 'messages')}><MessageCircle size={20} /><UnreadBadge count={inbox.unread_count} /></button>}
            {canMessage && <NotificationBell key={userId} notifications={notifications} onOpen={item => item.kind.startsWith('friend_') ? navigate(null, 'members') : item.kind === 'dm' ? navigate(null, 'messages', item.conversation_id) : navigate(item.room_id, 'posts', null, item.post_id)} />}
            <button className="icon-button settings-toggle" ref={settingsButton} aria-label="Settings" title="Settings" aria-current={view === 'settings' ? 'page' : undefined}
              onClick={() => view === 'settings' ? document.getElementById('settings-heading')?.focus() : openSettings()}><Settings size={20} aria-hidden="true" /></button>
            <button className="account" onClick={requireProfile} aria-label={accountName}>{profile && <Avatar name={profile.name} userId={userId} path={profile.avatar_path} />}<span className="topbar-account-name">{accountName}</span></button>
          </div>
        </header>

        <main id="main-content" className="content" tabIndex={-1}>
          {notice && view === 'members' && <p className="demo-note" role="status">{notice}</p>}
          {view === 'settings' ? <Suspense fallback={<p className="state" role="status">Opening settings…</p>}>
            <SettingsPage section={settingsSection} select={openSettings} close={closeSettings}
              user={sessionUser} eligible={canMessage} signIn={requireProfile} editProfile={requireProfile} signOut={signOut}
              editDetails={canMessage ? () => navigate(null, 'members', null, null, null, { editDetails: true }) : undefined}
              campus={registration?.institution} onCampusChange={updateCampusSharing} inbox={inbox} />
          </Suspense>
          : helpView ? <HelpPage view={view} /> : userId && !member && !checkingHome ? <section className="signin-state">
            {profileError ? <><h2>Couldn’t load your profile</h2><button className="text-button" onClick={requireProfile}>Try again</button></>
              : needsOnboarding ? <><h2>Finish registration</h2><p>Choose your school or university and country to join the community.</p><button className="primary" onClick={requireProfile}>Finish registration</button></>
              : <p role="status">Loading your profile…</p>}
          </section> : specialView ? <>
            {view === 'globe' ? (
              <Suspense fallback={<p className="state" role="status">Opening Student Globe…</p>}>
                <GlobePage key={userId || 'guest'} eligible={canMessage} loading={profileLoading} selectedCode={countryCode} selectedCityId={cityId} selectedSchoolName={schoolName} onSelect={changeGlobePlace} signIn={requireProfile} openMembers={code => navigate(null, 'members', null, null, code)} openCampus={openCampus} editProfile={() => navigate(null, 'members', null, null, null, { editProfile: true })} />
              </Suspense>
            ) : view === 'campus' ? (
              <CampusPage openMember={openMember} key={`${userId}:${institutionId}:${registration?.institution?.id}`} institutionId={institutionId}
                eligible={canMessage} signIn={requireProfile} editProfile={requireProfile} onOpen={openCampus} onBack={() => openCampus(null)}
                onGlobe={item => canMessage ? navigate(null, 'globe', null, null, item.country_code,
                  { cityId: item.globe_city_id, schoolName: item.id }) : requireProfile()}
                userId={userId} admin={admin} notice={notice} renderDiscussion={(campus, feedVersion) => <section aria-label="Campus discussions">
                  <div className="campus-discussion-header"><h2>Discussions</h2><button className="primary" onClick={() => setModal({ campus })}><Plus size={17} /> New post</button></div>
                  <Feed key={`${campus.room_id}:${revision}:${feedVersion}:${postId}`} campus={campus} roomId={campus.room_id} postId={postId} member canSave onRoom={navigate} {...actions} />
                </section>} />
            ) : view === 'study-groups' ? (
              <StudyGroupsPage key={`${userId}:${groupId}`} groupId={groupId} eligible={canMessage} signIn={requireProfile} onOpen={openStudyGroup}
                report={setModal} renderDiscussion={group => <section aria-label="Study group discussions">
                  <div className="campus-discussion-header"><h2>Discussions</h2><button className="primary" onClick={() => setModal({ studyGroup: group })}><Plus size={17} /> New post</button></div>
                  <Feed key={`${group.room_id}:${revision}:${postId}`} studyGroup={group} roomId={group.room_id} postId={postId}
                    member canSave onRoom={navigate} {...actions} />
                </section>} />
            ) : view === 'welcome' ? canMessage ? (
              <GettingStarted key={userId} userId={userId} profile={profile} institutionId={registration?.institution?.id}
                memberships={memberships} editProfile={() => navigate(null, 'members', null, null, null, { editDetails: true })}
                openCampus={openCampus} openInvites={() => setModal('invite')} openStudyGroups={() => openStudyGroup(null)}
                openPopular={() => {
                  navigate(null, 'posts', null, null, null, { sort: 'popular' });
                  requestAnimationFrame(() => document.getElementById('conversations')?.focus());
                }}
                openRecommendations={() => navigate(null, 'members', null, null, null, { showRecommendations: true })}
                openRooms={() => { navigate(null); requestAnimationFrame(() => document.getElementById('room-directory')?.focus()); }}
                onSkip={() => navigate(null)} />
            ) : <section className="signin-state"><h1>Getting started</h1><button className="primary" onClick={requireProfile}>Sign in or complete profile</button></section>
            : view === 'members' ? (
              <Suspense fallback={<p className="state" role="status">Opening member directory…</p>}>
                <MembersPage key={userId || 'guest'} userId={userId} eligible={canMessage} signIn={requireProfile}
                  countryCode={countryCode} startEditing={editProfile} editDetails={editDetails}
                  onReport={setModal} onInvite={() => setModal('invite')} openPrivacy={() => openSettings('privacy')} startRecommended={showRecommendations} clearRecommendations={() => clearRouteParams(['show'])}
                  campus={registration?.institution} profileLocationKey={JSON.stringify([profile?.country, profile?.school, registration?.institution])}
                  clearCountry={() => clearRouteParams(['country', 'city', 'school'])} clearProfileEdit={() => clearRouteParams(['edit'])}
                  openConversation={id => navigate(null, 'messages', id)} openMember={openMember} />
              </Suspense>
            ) : view === 'verification' ? <StudentVerification key={`${userId}:${profile?.school}`} userId={userId} eligible={canMessage} signIn={requireProfile} editProfile={requireProfile} /> : view === 'messages' ? <MessagesPage key={userId || 'guest'} userId={userId} eligible={canMessage} inbox={inbox} conversationId={conversationId} openConversation={id => navigate(null, 'messages', id)} signIn={requireProfile} openPrivacy={() => openSettings('privacy')} openMember={openMember} /> : view === 'ambassadors' ? <AmbassadorDirectory member={member} signIn={requireProfile} /> : <AdminPanel userId={userId} member={member} admin={admin} roleError={roleError} refreshRole={() => setRoleRetry(v => v + 1)} signIn={requireProfile} onChanged={() => setProfileRetry(v => v + 1)} openCampus={openCampus} />}
          </> : <>
          {!room ? <section className="welcome">
            <div className="welcome-copy"><span className="welcome-eyebrow">Different schools. A shared room.</span><h1>Welcome to<br /><em>Interoom.</em></h1><p>A place to talk about school, moving abroad, and the things your friends back home might not get.</p><div className="welcome-note"><button className="text-button" onClick={() => navigate('general', 'chat')}>Say hello in General <ArrowRight size={15} /></button><button className="text-button welcome-globe-link" onPointerEnter={prepareGlobe} onFocus={prepareGlobe} onClick={() => navigate(null, 'globe')}>Explore the Student Globe <ArrowUpRight size={15} /></button></div></div>
            <OrbitalGlobe onExplore={() => navigate(null, 'globe')} />
          </section> : <div className="page-intro">
            <button className="text-button back" onClick={() => navigate(null)}><ArrowLeft size={15} /> All conversations</button>
            <h1>{room.name}</h1><p>{room.description}</p>
            {canMessage && <RoomMembership key={room.id} roomId={room.id} memberships={memberships} />}
          </div>}

          {!room && view === 'posts' && !postId && <WorldQuestion member={canMessage} admin={Boolean(admin)}
            revision={worldQuestionRevision} onOpen={item => navigate(item.room_id, 'posts', null, item.post_id)}
            onExplore={() => navigate('culture-exchange', 'posts')} onSignIn={requireProfile}
            onClear={() => featureWorldQuestion(null)} />}
          {!supabase && <p className="demo-note">Interoom is being connected. Accounts and conversations will be available shortly.</p>}
          {profileError && <p className="state" role="alert">Couldn’t load your profile. <button className="text-button" onClick={requireProfile}>Try again</button></p>}
          {notice && <p className="demo-note" role="status">{notice}</p>}

          <div className="below">
            <section id="conversations" className="main-column" tabIndex={-1} aria-label={view === 'chat' ? 'Room chat' : 'Discussion feed'}>
              <div className="feed-toolbar">
                {room ? (
                  <div className="view-switch">
                    <button aria-pressed={view === 'posts'} onClick={() => navigate(roomId, 'posts')}>Posts<UnreadBadge count={roomUnread(roomId, 'posts')} label="unread posts" /></button>
                    <button aria-pressed={view === 'chat'} onClick={() => navigate(roomId, 'chat')}>Room chat<UnreadBadge count={roomUnread(roomId, 'chat')} label="unread room messages" /></button>
                  </div>
                ) : <h2>Conversations</h2>}
                {view === 'posts' && <button className="primary" onClick={() => profile ? setModal('compose') : requireProfile()}><Plus size={17} /> New post</button>}
              </div>
              {checkingHome ? <p className="state loading-discussions" role="status">Loading your profile…</p> : view === 'chat' ? (
                <Chat key={roomId} roomId={roomId} member={member} markRoomRead={notifications.readRoom} {...actions} />
              ) : (
                <Feed key={`${userId}:${roomId}:${revision}:${postId}:${sort}`} initialSort={sort ?? 'latest'} roomId={roomId} postId={postId} member={member} memberships={memberships} canSave={canMessage} onRoom={navigate} markRoomRead={notifications.readRoom} {...actions} />
              )}
            </section>

            <aside className="room-guide" id="room-directory" tabIndex={-1} aria-label="Room directory">
              <h2>Find your room</h2>
              {rooms.map(item => (
                <button key={item.id} onClick={() => navigate(item.id)}>
                  <span><strong>{item.name}</strong><small>{item.description}</small></span>
                  <ArrowRight size={16} className="room-arrow" />
                </button>
              ))}
              <p className="room-etiquette"><strong>A quick reminder</strong>Be kind, leave personal details out of public conversations, and use the flag to report a problem.</p>
            </aside>
          </div>
          </>}
        </main>
        <footer className="site-footer"><HelpLinks /></footer>
      </div>

      <div className="action-confirmation" role="status">{confirmation?.message}</div>
      {modal === 'auth' && (!userId || registration || recovery) && <Modal title={recovery ? 'Choose a new password' : needsOnboarding ? 'Finish registration' : profile ? 'Your profile' : supabase && !userId ? 'Sign in to Interoom' : 'Choose a display name'} close={() => { setModal(null); setAuthNotice(''); }}>
        <AuthForm key={`${userId}:${Boolean(profile)}:${recovery}:${authMode}`} initialMode={authMode} initialNotice={authNotice} recovery={recovery} metadata={sessionUser?.user_metadata}
          userId={userId} profile={profile} registration={registration} invitation={invitation} onClearInvitation={forgetInvitation} onSaved={handleProfileSaved} onSignOut={signOut}
          onInvite={canMessage ? () => setModal('invite') : undefined}
          onWelcome={() => { setModal(null); navigate(null, 'welcome'); }} />
      </Modal>}
      {modal === 'invite' && canMessage && <Modal title="Invite friends" close={() => setModal(null)}>
        <InvitationDashboard key={userId} admin={admin} />
      </Modal>}
      {(modal === 'compose' || modal?.campus || modal?.studyGroup) && <Compose selectedRoom={modal?.campus?.room_id ?? modal?.studyGroup?.room_id ?? roomId}
        space={modal?.campus ?? modal?.studyGroup} close={() => setModal(null)} onPosted={post => {
          navigate(post.room_id, 'posts', null, post.id);
          confirm('Post published', post.id);
          setRevision(value => value + 1);
        }} />}
      {memberPreview && canMessage && <Modal title="Member profile" anchor={preview.anchor} close={() => setPreview(null)}>
        <MemberMiniProfile memberId={memberPreview} key={memberPreview} onChanged={preview.onChanged}
          openConversation={id => { setPreview(null); navigate(null, 'messages', id); }} />
      </Modal>}
      {modal?.kind && <Modal title={modal.kind === 'user' ? 'Report member' : modal.kind === 'study_group' ? 'Report study group' : `Report ${modal.kind}`} close={() => setModal(null)}>
        <ReportForm report={modal} onSent={() => { setModal(null); setNotice('Report sent.'); }} />
      </Modal>}
    </div></AvatarProvider>
  );
}

createRoot(document.getElementById('root')).render(<App />);
