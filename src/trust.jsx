import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BadgeCheck, Flag, GraduationCap, ShieldCheck } from 'lucide-react';
import { supabase } from './community';
import { AmbassadorAdmin } from './ambassadors';
import { createTrustApi, schoolWebsite, trustError } from './trust-api';
import { ReplyReportImages } from './post-images';
import './trust.css';

const AdminAnalytics = lazy(() => import('./analytics').then(module => ({ default: module.AdminAnalytics })));
const CampusAdmin = lazy(() => import('./campus-admin').then(module => ({ default: module.CampusAdmin })));

export const trustApi = createTrustApi(supabase);
export function StudentBadge({ verification }) {
  const badge = Array.isArray(verification) ? verification[0] : verification;
  return badge ? <span className="student-badge" title="Student affiliation reviewed by Interoom admins"><BadgeCheck size={14} aria-hidden="true" />Verified student<span className="sr-only">, reviewed by Interoom admins</span></span> : null;
}

function useRefresh(load) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++generation.current; setLoading(true); setError('');
    try { const next = await load(); if (version === generation.current) setData(next); }
    catch (e) { if (version === generation.current) setError(trustError(e)); }
    finally { if (version === generation.current) setLoading(false); }
  }, [load]);
  useEffect(() => {
    refresh(); const recover = () => { if (!document.hidden) refresh(); };
    window.addEventListener('focus', recover);
    return () => { generation.current++; window.removeEventListener('focus', recover); };
  }, [refresh]);
  return { data, error, loading, refresh };
}

export function StudentVerification({ userId, eligible, signIn, editProfile = signIn, api = trustApi }) {
  const load = useCallback(() => eligible ? api.status() : Promise.resolve(null), [api, eligible, userId]);
  const { data, error: loadError, loading, refresh } = useRefresh(load);
  const [website, setWebsite] = useState(''), [explanation, setExplanation] = useState('');
  const [includedDomain, setIncludedDomain] = useState(null);
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const busy = useRef(false);
  async function act(action, message) {
    if (busy.current) return;
    busy.current = true; setPending(true); setError(''); setNotice('');
    try { await action(); setNotice(message); await refresh(); }
    catch (e) { setError(trustError(e)); }
    finally { busy.current = false; setPending(false); }
  }
  const request = data?.request;
  const emailOption = data?.school_email_option;
  const schoolEmailSelected = Boolean(emailOption && includedDomain === emailOption.domain);
  function submit(event) {
    event.preventDefault();
    act(() => schoolEmailSelected ? api.requestSchoolEmail(explanation) : api.request(website, explanation),
      'Request sent. Check here for the admin’s decision.');
  }
  return <section className="student-verification" aria-label="Student verification">
    <div className="page-intro"><span className="welcome-eyebrow"><GraduationCap size={16} /> A little more trust</span><h1>Student verification</h1><p>Let the community know you’re a student. An Interoom admin reviews your school affiliation before a badge appears.</p></div>
    {!eligible ? <div className="signin-state"><p>Sign in, confirm your email and complete your profile to request verification.</p><button className="primary" onClick={signIn}>Sign in or complete profile</button></div> : <>
      <div className="trust-toolbar"><p>Email confirmation and student verification are separate. You can keep using Interoom while your request is reviewed.</p><button className="text-button" disabled={loading || pending} onClick={refresh}>Refresh status</button></div>
      {loading && !data && <p role="status">Loading your verification…</p>}
      {loadError && <p className="error" role="alert">{loadError}</p>}
      {data && <div className="trust-card">
        <h2>{data.badge ? 'Your student badge' : request?.status === 'pending' ? 'Your request is with the admins' : 'Your school, your community'}</h2>
        {data.badge ? <><StudentBadge verification={data.badge} /><p>{data.badge.school}</p><p>Reviewed by Interoom admins. This is not an endorsement from your school. Changing your profile’s school removes the badge until it is reviewed again.</p></> : <>
          {request && <div className="trust-status"><span className={`trust-pill ${request.status}`}>{request.status}</span><p>School: {request.school}</p>{request.school_email_domain && <p>School email evidence: {request.school_email_domain}</p>}{request.review_note && <p><strong>Review feedback: </strong>{request.review_note}</p>}</div>}
          {request?.status === 'pending' ? <><p>Only you and Interoom admins can see your request and review notes.</p><button className="text-button" disabled={pending || loading} onClick={() => act(() => api.cancel(request), 'Request cancelled.')}>Cancel request</button></> : <>
            <p><strong>School: </strong>{data.school || 'Not set yet'} <button type="button" className="text-button" onClick={editProfile}>Edit school in profile</button></p>
            {(data.school || '').trim().length < 2 ? <p>Add your school to your profile first, then return here.</p> : <form className="trust-form" onSubmit={submit}>
              {emailOption ? <>
                <label className="trust-confirm"><input type="checkbox" checked={schoolEmailSelected} onChange={e => setIncludedDomain(e.target.checked ? emailOption.domain : null)} disabled={pending} />Include my confirmed Interoom account email domain ({emailOption.domain}) as evidence</label>
                {schoolEmailSelected && <p className="trust-hint trust-criteria"><strong>School eligibility criteria </strong>{emailOption.eligibility_criteria}</p>}
              </> : <p className="trust-hint">School email evidence requires a confirmed Interoom account email on an approved domain for this school. You can apply manually below.</p>}
              {!schoolEmailSelected && <label>School website <span>(optional)</span><input type="url" placeholder="https://your-school.org" maxLength={240} value={website} onChange={e => setWebsite(e.target.value)} disabled={pending} pattern="https://.*" /></label>}
              <label>How can admins confirm your student eligibility?<textarea rows={5} minLength={20} maxLength={1000} required value={explanation} onChange={e => setExplanation(e.target.value)} disabled={pending} /></label>
              <p className="trust-hint">Share only what’s needed. Keep identity documents, student cards, home addresses, passwords and private contact details out of your request. Admins review current school affiliation and international student eligibility.</p>
              <button className="primary" disabled={pending || loading || explanation.trim().length < 20}>{pending ? 'Sending…' : 'Request student verification'}</button>
            </form>}
          </>}
        </>}
      </div>}
      {error && <p className="error" role="alert">{error}</p>}{notice && <p className="role-status" role="status">{notice}</p>}
    </>}
  </section>;
}

const labels = { approve: 'Approve verification', reject: 'Decline request', revoke: 'Revoke badge', hide: 'Hide content', restore: 'Restore content', resolve: 'Mark reviewed', dismiss: 'Dismiss report' };
export function ReviewCard({ kind, item, userId, api, onChanged, campus = false }) {
  const [decision, setDecision] = useState(''), [note, setNote] = useState(''), [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false), [error, setError] = useState(''); const busy = useRef(false);
  const verification = kind === 'verification', own = verification && item.user_id === userId;
  const schoolEmail = verification && Boolean(item.school_email_domain);
  const canApprove = !schoolEmail || item.school_email_domain_version != null;
  const actions = verification ? item.status === 'pending' ? [...(canApprove ? ['approve'] : []), 'reject'] : item.status === 'approved' ? ['revoke'] : []
    : [...(item.content_available ? [item.hidden ? 'restore' : 'hide'] : []), ...(item.status === 'pending' ? ['resolve','dismiss'] : [])];
  const website = schoolWebsite(item.school_website);
  const title = verification ? item.name : campus ? `Reported ${item.kind}` : item.author_name || 'Deleted member';
  return <article className="trust-card" aria-label={verification ? `Verification for ${item.name}` : campus ? title : `Report about ${title}`}>
    <header><div><h2>{title}</h2><small>{new Date(item.created_at).toLocaleString()}</small></div><span className={`trust-pill ${item.status}`}>{item.status}</span></header>
    {verification ? <>
      <p><strong>School: </strong>{item.school}</p>
      {!schoolEmail && <p><strong>Account email: </strong>{item.email || 'Not available'}</p>}
      {item.current_school !== item.school && <p className="error">The profile school has changed: {item.current_school}</p>}
      {schoolEmail && <p><strong>Confirmed account domain </strong>{item.school_email_domain}</p>}
      {schoolEmail && canApprove && <p className="trust-criteria"><strong>School eligibility criteria </strong>{item.school_email_eligibility_criteria}</p>}
      {schoolEmail && !canApprove && item.status === 'pending' && <p className="error">The school email evidence is no longer current. Decline this request with feedback so the student can reapply.</p>}
      {website && <p><a href={website} target="_blank" rel="noopener noreferrer">Visit submitted school website ↗</a></p>}
      <p className="trust-copy">{item.explanation}</p>
      {item.status === 'pending' && <p className="trust-hint">Confirm current school affiliation and international student eligibility through independently trusted evidence. A confirmed email establishes ownership of that address.</p>}
    </> : <>
      {campus ? (item.hidden && <p>Content hidden</p>) : <p><strong>{item.kind === 'user' ? 'Reported member' : item.kind === 'dm' ? 'Reported private message' : item.kind === 'message' ? 'Room chat message' : item.kind === 'reply' ? 'Reply' : item.kind === 'study_group' ? 'Study group' : 'Post'}</strong> · Reported by {item.reporter_name || 'Deleted member'}{item.hidden && ' · Content hidden'}</p>}
      <p><strong>Reason: </strong>{item.reason}</p>{item.kind !== 'user' && !(item.kind === 'reply' && item.body_snapshot === '') && <blockquote className="trust-copy">{item.body_snapshot || 'Content was already unavailable when this report was imported.'}</blockquote>}
      {item.kind === 'reply' && item.may_review !== false && <ReplyReportImages reportId={item.id} />}
      {item.kind === 'dm' && <p className="trust-hint">Only the reported message is shown. Reviewing or dismissing records your decision; it does not delete the message or restrict an account.</p>}
      {item.kind !== 'dm' && item.kind !== 'user' && !item.content_available && <p>Original content has been deleted. The report snapshot remains available for review.</p>}
    </>}
    {item.review_note && <p><strong>Last review: </strong>{item.review_note}</p>}
    {item.history?.length > 0 && <details className="trust-history"><summary>Review history ({item.history.length})</summary><ol>{item.history.map(event => <li key={event.id}><strong>{labels[event.action] || event.action.replaceAll('_',' ')}</strong> · {new Date(event.created_at).toLocaleString()}<p>{event.note}</p></li>)}</ol></details>}
    {own ? <p>Another admin must review your verification request.</p> : item.may_review === false ? <p>Another moderator must review this report.</p> : actions.length > 0 && <form className="trust-form" onSubmit={async e => {
      e.preventDefault(); if (busy.current || !actions.includes(decision) || (decision === 'approve' && !confirmed)) return; busy.current = true; setPending(true); setError('');
      try { await api.review(kind,item,decision,note,confirmed); setDecision(''); setNote(''); setConfirmed(false); await onChanged(); }
      catch (e) { setError(trustError(e)); } finally { busy.current = false; setPending(false); }
    }}>
      <label>Decision<select value={decision} onChange={e => { setDecision(e.target.value); setConfirmed(false); }} required disabled={pending}><option value="">Choose a decision</option>{actions.map(action => <option key={action} value={action}>{labels[action]}</option>)}</select></label>
      {decision && <>
        <label>{verification ? 'Review note (visible to this student)' : 'Private moderator note'}<textarea rows={3} required minLength={5} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} disabled={pending} /></label>
        {decision === 'approve' && <label className="trust-confirm"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={pending} />I independently confirmed this person’s current school affiliation and international student eligibility{schoolEmail && ' using the criteria above'}.</label>}
        {decision === 'hide' && <p>Members will no longer see this content. The original is retained and can be restored here.</p>}
        <button className="primary" disabled={pending || note.trim().length < 5 || (decision === 'approve' && !confirmed)}>{pending ? 'Saving…' : labels[decision]}</button>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>}
  </article>;
}

const newSchoolDomain = { domain: '', school: '', eligibility_criteria: '', active: true, version: null };

function SchoolEmailDomains({ api }) {
  const [page, setPage] = useState(0), [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(false), [saveError, setSaveError] = useState(''), [notice, setNotice] = useState('');
  const busy = useRef(false);
  const load = useCallback(async () => ({ ...await api.domains(page), page }), [api, page]);
  const { data, error, loading, refresh } = useRefresh(load);
  const visible = data?.page === page ? data : null;
  function openEditor(domain) {
    setEditor(domain); setSaveError(''); setNotice('');
  }
  function update(field, value) {
    setEditor(domain => ({ ...domain, [field]: value }));
  }
  async function save(event) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true; setPending(true); setSaveError(''); setNotice('');
    try {
      const saved = await api.saveDomain(editor);
      setEditor(null); setNotice(`Saved ${saved.domain}.`);
      await refresh();
    } catch (e) {
      if (e?.code === '22023') setSaveError('Enter a valid email domain, school name and eligibility criteria.');
      else if (e?.code === '40001') {
        setSaveError(editor.version == null ? 'This domain already exists. Edit its existing entry.' : 'This domain changed. Cancel and reopen the editor to see the latest settings.');
        await refresh();
      } else setSaveError(trustError(e));
    } finally { busy.current = false; setPending(false); }
  }
  return <div className="trust-domains">
    <div className="trust-toolbar">
      <p>Approve exact domains for school-issued student accounts and record the eligibility criteria reviewers must apply.</p>
      {!editor && <button className="primary" onClick={() => openEditor(newSchoolDomain)}>Add school email domain</button>}
    </div>
    {editor && <div className="trust-card trust-domain-editor">
      <h2>{editor.version == null ? 'Add school email domain' : 'Edit school email domain'}</h2>
      <form className="trust-form" key={editor.version == null ? 'new' : editor.domain} onSubmit={save}>
        <label>Email domain<input type="text" inputMode="url" autoCapitalize="none" spellCheck={false} required maxLength={253}
          placeholder="students.school.example" value={editor.domain} readOnly={editor.version != null} disabled={pending} onChange={e => update('domain', e.target.value)} autoFocus={editor.version == null} /></label>
        <label>School name <span>Use the school name students save on their Interoom profiles.</span><input type="text" required minLength={2} maxLength={120}
          value={editor.school} disabled={pending} onChange={e => update('school', e.target.value)} autoFocus={editor.version != null} /></label>
        <label>International student eligibility criteria <span>Applicants can see these criteria. Keep them free of personal information.</span>
          <textarea required minLength={10} maxLength={1000} rows={4} value={editor.eligibility_criteria} disabled={pending} onChange={e => update('eligibility_criteria', e.target.value)} /></label>
        <label className="trust-confirm"><input type="checkbox" checked={editor.active} disabled={pending} onChange={e => update('active', e.target.checked)} />Allow this domain for school email evidence</label>
        <div className="dialog-actions">
          <button className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save domain'}</button>
          <button type="button" className="text-button" disabled={pending} onClick={() => openEditor(null)}>Cancel</button>
        </div>
        {saveError && <p className="error" role="alert">{saveError}</p>}
      </form>
    </div>}
    {notice && <p className="role-status" role="status">{notice}</p>}
    {loading && <p role="status">Loading school email domains…</p>}
    {error && <p className="error" role="alert">{error} <button className="text-button" disabled={loading} onClick={refresh}>Try again</button></p>}
    {visible && !loading && !error && <>
      {visible.items.length === 0 ? <p className="state">No school email domains have been added.</p> : <div className="trust-list">{visible.items.map(item => <article className="trust-card" key={item.domain}>
        <header><div><h2>{item.school}</h2><small>{item.domain}</small></div><span className={`trust-pill ${item.active ? 'approved' : ''}`}>{item.active ? 'Active' : 'Inactive'}</span></header>
        <p className="trust-criteria">{item.eligibility_criteria}</p>
        <button type="button" className="text-button" aria-label={`Edit domain ${item.domain}`} disabled={Boolean(editor)} onClick={() => openEditor(item)}>Edit domain</button>
      </article>)}</div>}
      {(visible.total > 25 || page > 0) && <nav className="pagination" aria-label="School email domain pages">
        <button className="text-button" disabled={!page || Boolean(editor)} onClick={() => setPage(p => p - 1)}>Previous</button><span>Page {page + 1}</span>
        <button className="text-button" disabled={(page + 1) * 25 >= visible.total || Boolean(editor)} onClick={() => setPage(p => p + 1)}>Next</button>
      </nav>}
    </>}
  </div>;
}

function ReviewQueue({ kind, userId, api }) {
  const [filter, setFilter] = useState('pending'), [page, setPage] = useState(0), [notice, setNotice] = useState('');
  const key = `${kind}:${filter}:${page}`;
  const load = useCallback(async () => ({ ...await api.queue(kind, filter, page), key }), [api, kind, filter, page, key]);
  const { data, error, loading, refresh } = useRefresh(load); const visible = data?.key === key ? data : null;
  const verification = kind === 'verification';
  const statuses = verification ? ['pending','approved','rejected','cancelled','revoked','all'] : ['pending','resolved','dismissed','all'];
  return <>
    <div className="trust-toolbar"><label>Show<select value={filter} disabled={loading} onChange={e => { setFilter(e.target.value); setPage(0); setNotice(''); }}>{statuses.map(status => <option value={status} key={status}>{status[0].toUpperCase()+status.slice(1)}</option>)}</select></label><button className="text-button" disabled={loading} onClick={refresh}>Refresh queue</button></div>
    {loading && <p role="status">Loading queue…</p>}{error && <p className="error" role="alert">{error}</p>}{notice && <p role="status" className="role-status">{notice}</p>}
    {visible && !loading && !error && <><p>{visible.total} {visible.total === 1 ? 'item' : 'items'}{filter !== 'all' && ` · ${filter}`}</p>
      {visible.items.length === 0 ? <p className="state">Nothing to review here.</p> : <div className="trust-list">{visible.items.map(item => <ReviewCard key={`${item.id}:${item.version}:${item.school_email_domain_version ?? ''}`} kind={kind} item={item} userId={userId} api={api} onChanged={async () => { setNotice('Review saved.'); await refresh(); }} />)}</div>}
      {(visible.total > 25 || page > 0) && <nav className="pagination" aria-label="Review queue pages"><button className="text-button" disabled={!page} onClick={() => setPage(p => p-1)}>Previous</button><span>Page {page+1}</span><button className="text-button" disabled={(page+1)*25 >= visible.total} onClick={() => setPage(p => p+1)}>Next</button></nav>}
    </>}
  </>;
}

export function TrustAdmin({ kind, userId, api = trustApi }) {
  const [section, setSection] = useState('requests');
  const verification = kind === 'verification';
  return <section className="trust-admin" aria-label={verification ? 'Student verification' : 'Moderation reports'}>
    <div className="page-intro"><span className="welcome-eyebrow">{verification ? <ShieldCheck size={15} /> : <Flag size={15} />} Interoom administration</span><h1>{verification ? 'Student verification' : 'Reported content'}</h1><p>{verification ? 'Review school affiliation, give feedback and manage student badges.' : 'Review reports, hide or restore community content, and record moderation decisions.'}</p></div>
    {verification && <div className="view-switch trust-verification-sections" role="group" aria-label="Verification tools">
      <button aria-pressed={section === 'requests'} onClick={() => setSection('requests')}>Requests</button>
      <button aria-pressed={section === 'domains'} onClick={() => setSection('domains')}>School email domains</button>
    </div>}
    {verification && section === 'domains' ? <SchoolEmailDomains api={api} /> : <ReviewQueue kind={kind} userId={userId} api={api} />}
  </section>;
}

export function AdminPanel(props) {
  const [tab, setTab] = useState('users');
  if (!props.member || !props.admin) return <AmbassadorAdmin {...props} />;
  return <><nav className="view-switch trust-tabs" aria-label="Admin sections">{[
    ['users', 'Registered users'], ['verification', 'Verification'], ['report', 'Reports'],
    ['campuses', 'Institution locations'], ['analytics', 'Analytics'],
  ].map(([value, label]) => <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{label}</button>)}</nav>
    {tab === 'users' && <AmbassadorAdmin {...props} />}
    <Suspense fallback={<p className="state" role="status">Loading admin tools…</p>}>
      {tab === 'campuses' && <CampusAdmin key={props.userId} openCampus={props.openCampus} />}
      {tab === 'analytics' && <AdminAnalytics key={props.userId} />}
    </Suspense>
    {['verification', 'report'].includes(tab) && <TrustAdmin key={`${tab}:${props.userId}`} kind={tab} userId={props.userId} />}
  </>;
}
