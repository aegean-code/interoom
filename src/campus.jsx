import React, { useCallback, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Avatar } from './avatar';
import { Status, useAction, useResource } from './async-ui';
import { campusApi } from './campus-api';
import { InstitutionDirectory } from './institution-directory';
import { setRoomMembership } from './community';
import { ReviewCard, trustApi } from './trust';
import { trustError } from './trust-api';
import './campus.css';

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const pageSize = 24;
const locationLabel = campus => [campus.campus, campus.city, countryNames.of(campus.country_code)].filter(Boolean).join(' · ');

function CampusResults({ resource, page, setPage, empty, label, children }) {
  return <>
    <Status resource={resource} />
    {resource.items?.length === 0 && <p className="state">{empty}</p>}
    {resource.items?.length > 0 && <div className="trust-list">{resource.items.slice(0, pageSize).map(children)}</div>}
    {(page > 0 || resource.items?.length > pageSize) && <nav className="pagination" aria-label={label}>
      <button className="text-button" disabled={!page} onClick={() => setPage(n => n - 1)}>Previous</button>
      <span>Page {page + 1}</span>
      <button className="text-button" disabled={!(resource.items?.length > pageSize)} onClick={() => setPage(n => n + 1)}>Next</button>
    </nav>}
  </>;
}

function CampusMembers({ room, openMember }) {
  const [page, setPage] = useState(0);
  const load = useCallback(() => campusApi.members(room, page), [room, page]);
  const resource = useResource(load);
  return <section aria-label="Campus members">
    <h2>Members</h2>
    <CampusResults resource={resource} page={page} setPage={setPage} label="Campus member pages" empty="The member directory is unavailable here.">
      {person => <article className="trust-card campus-member" key={person.id}>
        <button className="member-avatar-button" aria-label={`View ${person.name}'s profile`} aria-haspopup="dialog"
          onClick={event => openMember(person.id, event.currentTarget)}><Avatar userId={person.id} name={person.name} path={person.avatar_path} /></button>
        <div><button className="member-name-button" aria-haspopup="dialog" onClick={event => openMember(person.id, event.currentTarget)}><strong>{person.name}</strong></button>{person.username && <small>@{person.username}</small>}</div>
      </article>}
    </CampusResults>
  </section>;
}

function Application({ room, item, userId, admin, refresh }) {
  const [confirming, setConfirming] = useState(false);
  const { run, pending, error } = useAction();
  const canReview = userId !== item.user_id && (admin || !item.moderator);
  const apply = action => run(async () => {
    await campusApi.reviewAccess(room, item, action);
    setConfirming(false);
    await refresh();
  }, trustError);
  return <article className="trust-card">
    <header><div><h3>{item.name}</h3>{item.username && <small>@{item.username}</small>}</div>
      <span className={`trust-pill ${item.status}`}>{item.status}</span>
    </header>
    {item.verified_student && <p>Existing student verification badge for this school</p>}
    {item.moderator && <p>Campus moderator</p>}
    {canReview && <div className="dialog-actions">
      {item.linked && item.status !== 'approved' && !confirming &&
        <button className="account" disabled={pending} onClick={() => setConfirming(true)}>Approve access</button>}
      {item.status === 'pending' && <button className="text-button" disabled={pending} onClick={() => apply('decline')}>Decline request</button>}
      {item.status === 'approved' && <button className="text-button" disabled={pending} onClick={() => apply('revoke')}>Revoke access</button>}
      {admin && item.status === 'approved' && (item.ambassador || item.moderator) &&
        <button className="account" disabled={pending} onClick={() => apply(item.moderator ? 'remove_moderator' : 'assign_moderator')}>
          {item.moderator ? 'Remove moderator' : 'Assign moderator'}
        </button>}
    </div>}
    {confirming && <div className="trust-form">
      <p>Confirm that you independently verified this student’s eligibility for this institution.</p>
      <div className="dialog-actions">
        <button className="primary" disabled={pending} onClick={() => apply('approve')}>Confirm approval</button>
        <button className="text-button" disabled={pending} onClick={() => setConfirming(false)}>Cancel</button>
      </div>
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
  </article>;
}

function CampusModeration({ room, userId, admin, reports, onChange }) {
  const [page, setPage] = useState(0);
  const load = useCallback(() => reports ? campusApi.reports(room, page) : campusApi.applications(room, page), [room, page, reports]);
  const resource = useResource(load);
  async function refresh() {
    await resource.refresh();
    onChange();
  }
  return <section aria-label={reports ? 'Campus reports' : 'Campus access requests'}>
    <div className="campus-discussion-header">
      <h2>{reports ? 'Reports' : 'Access requests'}</h2>
      <button className="text-button" type="button" onClick={resource.refresh}>Refresh queue</button>
    </div>
    <CampusResults resource={resource} page={page} setPage={setPage} label={reports ? 'Campus report pages' : 'Campus request pages'}
      empty={reports ? 'No campus reports.' : 'No campus access requests.'}>
      {item => reports
        ? <ReviewCard key={`${item.id}:${item.version}`} kind="report" item={{ ...item, content_available: item.hidden !== null }} api={trustApi} onChanged={refresh} campus />
        : <Application key={`${item.user_id}:${item.version}`} room={room} item={item} userId={userId} admin={admin} refresh={refresh} />}
    </CampusResults>
  </section>;
}

const accessMessages = {
  pending: 'A school moderator will review your request.',
  declined: 'Your request was declined. A school moderator can review it again.',
  revoked: 'Your access was revoked. A school moderator can review it again.',
};

function CampusCommunity({ campus, openMember, refresh, onBack, editProfile, renderDiscussion, userId, admin, notice }) {
  const [tab, setTab] = useState('discussions');
  const [feedVersion, setFeedVersion] = useState(0);
  const { run, pending, error } = useAction();
  const { room_id: room, joined, approved, linked, application_status: status, can_manage: canManage } = campus;
  const tabs = [
    ...(joined ? [['discussions', 'Discussions'], ['members', 'Members']] : []),
    ...(canManage ? [['applications', 'Access requests'], ['reports', 'Reports']] : []),
  ];
  const visibleTab = tabs.some(([key]) => key === tab) ? tab : tabs[0]?.[0];
  function changeMembership() {
    run(async () => {
      await setRoomMembership(room, !joined);
      setTab('discussions');
      await refresh();
    }, trustError);
  }
  function requestAccess() {
    run(async () => { await campusApi.requestAccess(room); await refresh(); }, trustError);
  }
  return <section className="campus-page">
    <div className="page-intro">
      <button className="text-button back" onClick={onBack}><ArrowLeft size={15} /> Interoom Campus</button>
      <h1>{campus.name}</h1>
      <p>{locationLabel(campus)}</p>
      {campus.description && <p>{campus.description}</p>}
      {approved && <button className="account" disabled={pending} onClick={changeMembership}>{joined ? 'Leave community' : 'Join community'}</button>}
      {!approved && !linked && <p>Link this institution in your profile to request access. <button className="text-button" onClick={editProfile}>Edit profile</button></p>}
      {!approved && linked && (status ? <p role="status">{accessMessages[status]}</p>
        : <button className="primary" disabled={pending} onClick={requestAccess}>Request access</button>)}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    {notice && <p className="demo-note" role="status">{notice}</p>}
    {tabs.length > 0 && <nav className="view-switch campus-tabs" aria-label="Campus sections">
      {tabs.map(([key, label]) => <button key={key} aria-pressed={visibleTab === key} onClick={() => setTab(key)}>{label}</button>)}
    </nav>}
    {joined && visibleTab === 'discussions' && renderDiscussion(campus, feedVersion)}
    {joined && visibleTab === 'members' && <CampusMembers room={room} openMember={openMember} />}
    {canManage && ['applications', 'reports'].includes(visibleTab) && <CampusModeration key={visibleTab} room={room} userId={userId} admin={admin}
      reports={visibleTab === 'reports'} onChange={() => setFeedVersion(value => value + 1)} />}
  </section>;
}

export function CampusPage({ institutionId, eligible, signIn, onOpen, onGlobe, onBack, ...communityProps }) {
  const [listing, setListing] = useState('communities');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const load = useCallback(() => eligible && (institutionId || listing === 'communities') ? campusApi.directory(institutionId, search, page) : Promise.resolve([]), [eligible, institutionId, search, page, listing]);
  const resource = useResource(load);
  if (!eligible && institutionId) return <section className="signin-state">
    <h1>Interoom Campus</h1><p>Sign in and complete your profile to browse school communities.</p>
    <button className="primary" onClick={signIn}>Sign in or complete profile</button>
  </section>;
  if (institutionId) {
    if (resource.items?.[0]) return <CampusCommunity campus={resource.items[0]} refresh={resource.refresh} onBack={onBack} {...communityProps} />;
    return <section className="campus-page">
      <button className="text-button back" onClick={onBack}><ArrowLeft size={15} /> Interoom Campus</button>
      <Status resource={resource} />
      {resource.items?.length === 0 && <p className="state">This institution has no Campus community.</p>}
    </section>;
  }
  return <section className="campus-page">
    <div className="page-intro"><h1>Interoom Campus</h1><p>Find participating communities and public institution listings.</p></div>
    {eligible && <nav className="view-switch campus-tabs" aria-label="School discovery">
      <button aria-pressed={listing === 'communities'} onClick={() => setListing('communities')}>Campus communities</button>
      <button aria-pressed={listing === 'institutions'} onClick={() => setListing('institutions')}>All institutions</button>
    </nav>}
    {!eligible || listing === 'institutions' ? <InstitutionDirectory onGlobe={onGlobe} onCampus={onOpen} /> : <>
    <form className="member-search-form" onSubmit={event => { event.preventDefault(); setSearch(draft.trim()); setPage(0); }}>
      <label className="sr-only" htmlFor="campus-search">Search communities</label>
      <input id="campus-search" type="search" placeholder="Search by school or city" maxLength={120} value={draft} onChange={event => setDraft(event.target.value)} />
      <button className="account">Search</button>
    </form>
    <CampusResults resource={resource} page={page} setPage={setPage} label="Campus community pages"
      empty={search ? 'No matching Campus communities.' : 'No Campus communities are open yet.'}>
      {campus => <article className="trust-card" key={campus.institution_id}>
        <header><div><h2>{campus.name}</h2><small>{locationLabel(campus)}</small></div>
          {campus.joined && <span className="trust-pill approved">Joined</span>}
        </header>
        {campus.description && <p>{campus.description}</p>}
        <button className="text-button" onClick={() => onOpen(campus.institution_id)}>Open community <ArrowRight size={15} /></button>
      </article>}
    </CampusResults>
    </>}
  </section>;
}
