import React, { useCallback, useState } from 'react';
import { ArrowLeft, Flag } from 'lucide-react';
import { Status, useAction, useResource } from './async-ui';
import { supabase } from './community';

const pageSize = 24;
async function rpc(name, args, signal) {
  const request = supabase.rpc(name, args);
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return data;
}

export function moderateStudyPost(groupId, postId, action) {
  return rpc('study_group_moderate_post', { target_group: groupId, target_post: postId, action });
}

export function StudyResourceText({ body }) {
  return body.split(/(https?:\/\/[^\s<>"']+)/gi).map((part, index) => {
    if (index % 2 === 0) return part;
    const url = part.replace(/[.,!?;)]+$/, '');
    return <React.Fragment key={index}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a>{part.slice(url.length)}</React.Fragment>;
  });
}

function Pagination({ label, items, page, setPage }) {
  if (!page && !(items?.length > pageSize)) return null;
  return <nav className="pagination" aria-label={label}>
    <button type="button" className="text-button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
    <span>Page {page + 1}</span>
    <button type="button" className="text-button" disabled={!(items?.length > pageSize)} onClick={() => setPage(page + 1)}>Next</button>
  </nav>;
}

function GroupSummary({ group }) {
  return <>
    <p className="study-description">{group.description}</p>
    <ul className="study-tags" aria-label="Subject tags">{group.tags.map(tag => <li key={tag}>{tag}</li>)}</ul>
  </>;
}

function CreateGroup({ onCreated, close }) {
  const { run, pending, error } = useAction();
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const tags = form.get('tags').split(',').map(tag => tag.trim()).filter(Boolean);
    run(async () => {
      const id = await rpc('study_group_create', {
        group_name: form.get('name'), description: form.get('description'), subject_tags: tags,
        approval_required: form.get('visibility') === 'private',
      });
      onCreated(id);
    }, cause => {
      if (cause.code === 'P0001') return 'You’ve reached the group creation limit. Try again later.';
      if (cause.code === '22023') return 'Check the name, description and subject tags. Use up to six unique tags.';
      return 'Couldn’t create the study group. Try again.';
    });
  }

  return <form className="trust-card trust-form" onSubmit={submit}>
    <h2>Create a study group</h2>
    <label>Name<input name="name" required minLength={3} maxLength={80} disabled={pending} /></label>
    <label>Description<textarea name="description" rows={3} required minLength={10} maxLength={500} disabled={pending} /></label>
    <label>Subject tags<input name="tags" required maxLength={185} disabled={pending} placeholder="IB, Physics" />
      <small>Separate up to six tags with commas.</small></label>
    <label>Membership<select name="visibility" disabled={pending}>
      <option value="public">Public · anyone registered can join</option>
      <option value="private">Private · owner approves requests</option>
    </select></label>
    <small>Names, descriptions and tags appear in the directory. Only group members can read discussions.</small>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="dialog-actions">
      <button className="primary" disabled={pending}>{pending ? 'Creating…' : 'Create group'}</button>
      <button type="button" className="text-button" disabled={pending} onClick={close}>Cancel</button>
    </div>
  </form>;
}

function RequestRow({ group, request, refresh }) {
  const { run, pending, error } = useAction();
  function review(approve) {
    run(async () => {
      await rpc('study_group_review', {
        target_group: group.id, applicant: request.member_id, requested_at: request.requested_at, approve,
      });
      await refresh();
    }, 'Couldn’t review this request. Refresh the list and try again.');
  }

  return <article className="trust-card">
    <strong>{request.name}</strong>{request.username && <small>@{request.username}</small>}
    <div className="dialog-actions">
      <button type="button" className="account" disabled={pending} onClick={() => review(true)}>Approve</button>
      <button type="button" className="text-button" disabled={pending} onClick={() => review(false)}>Decline</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </article>;
}

function Requests({ group }) {
  const [page, setPage] = useState(0);
  const load = useCallback(signal => rpc('study_group_requests', { target_group: group.id, page_number: page }, signal), [group.id, page]);
  const resource = useResource(load);
  return <div className="trust-list">
    <Status resource={resource} loading="Loading requests…" />
    {resource.items?.length === 0 && <p className="state">No requests on this page.</p>}
    {resource.items?.slice(0, pageSize).map(item =>
      <RequestRow key={item.member_id} group={group} request={item} refresh={resource.refresh} />)}
    <Pagination label="Request pages" items={resource.items} page={page} setPage={setPage} />
  </div>;
}

function GroupDetail({ group, refresh, goBack, report, renderDiscussion }) {
  const [closing, setClosing] = useState(false);
  const [showRequests, setShowRequests] = useState(false);
  const { run, pending, error } = useAction();
  const joined = group.membership === 'joined';
  const requested = group.membership === 'pending';

  function changeMembership(join) {
    run(async () => {
      await rpc('study_group_membership', { target_group: group.id, join_group: join });
      if (!join && group.can_manage) goBack();
      else await refresh();
    }, 'Couldn’t change your membership. Refresh the group and try again.');
  }

  return <>
    <div className="page-intro">
      <button type="button" className="text-button back" onClick={goBack}><ArrowLeft size={15} /> Study groups</button>
      <h1>{group.name}</h1>
      <GroupSummary group={group} />
      <p className="study-access">{group.approval_required ? 'Private · approval required' : 'Open to join · Members read discussions'}</p>
      <div className="dialog-actions">
        {group.can_manage ? <>
          {group.approval_required && <button type="button" className="account" aria-expanded={showRequests} onClick={() => setShowRequests(value => !value)}>Membership requests</button>}
          <button type="button" className="text-button" disabled={pending} onClick={() => setClosing(value => !value)}>Close group and leave</button>
        </> : <>
          <button type="button" className={joined || requested ? 'text-button' : 'primary'} disabled={pending}
            onClick={() => changeMembership(!group.membership)}>
            {joined ? 'Leave group' : requested ? 'Cancel request' : group.approval_required ? 'Request to join' : 'Join group'}
          </button>
          <button type="button" className="text-button" onClick={() => report({ kind: 'study_group', id: group.id })}><Flag size={15} /> Report group</button>
        </>}
      </div>
      {requested && <p role="status">Your request is pending.</p>}
      {joined && !group.can_discuss && <p role="status">Discussion access is unavailable.</p>}
      {closing && <div className="dialog-actions">
        <p>Closing the group removes it from the directory and ends discussion access for everyone. Posts are retained for moderation.</p>
        <button type="button" className="text-button danger" disabled={pending} onClick={() => changeMembership(false)}>Confirm close and leave</button>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    {group.can_manage && showRequests && <Requests group={group} />}
    {group.can_discuss && renderDiscussion(group)}
  </>;
}

export function StudyGroupsPage({ groupId, eligible, signIn, onOpen, report, renderDiscussion }) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [own, setOwn] = useState(false);
  const [page, setPage] = useState(0);
  const [creating, setCreating] = useState(false);
  const load = useCallback(signal => eligible ? rpc('study_group_directory', {
    target_group: groupId, search_text: groupId ? '' : query, own_groups: !groupId && own, page_number: groupId ? 0 : page,
  }, signal) : Promise.resolve([]), [eligible, groupId, query, own, page]);
  const directory = useResource(load);

  if (!eligible) return <section className="signin-state">
    <h1>Study groups</h1><p>Sign in and complete your profile to find or start a study group.</p>
    <button type="button" className="primary" onClick={signIn}>Sign in</button>
  </section>;
  if (groupId) return <section className="study-groups" aria-label="Study group">
    <Status resource={directory} loading="Loading study group…" />
    {directory.items?.length === 0 && <div className="page-intro">
      <button type="button" className="text-button back" onClick={() => onOpen(null)}><ArrowLeft size={15} /> Study groups</button>
      <h1>Study group unavailable</h1>
    </div>}
    {directory.items?.[0] && <GroupDetail group={directory.items[0]} refresh={directory.refresh}
      goBack={() => onOpen(null)} report={report} renderDiscussion={renderDiscussion} />}
  </section>;

  return <section className="study-groups" aria-label="Study groups">
    <div className="page-intro member-page-heading">
      <div><h1>Study groups</h1><p>Find students taking the same subjects or preparing for the same exams.</p></div>
      {!creating && <button type="button" className="primary" onClick={() => setCreating(true)}>Create group</button>}
    </div>
    {creating && <CreateGroup close={() => setCreating(false)} onCreated={id => { setCreating(false); onOpen(id); }} />}
    <nav className="view-switch" aria-label="Study group filters">
      <button type="button" aria-pressed={!own} onClick={() => { setOwn(false); setPage(0); }}>Find groups</button>
      <button type="button" aria-pressed={own} onClick={() => { setOwn(true); setPage(0); }}>My groups</button>
    </nav>
    <form className="member-search-form" onSubmit={event => { event.preventDefault(); setQuery(draft.trim()); setPage(0); }}>
      <input type="search" aria-label="Search by subject or group name" placeholder="Search groups by name or subject" maxLength={120} value={draft} onChange={event => setDraft(event.target.value)} />
      <button className="account">Search</button>
    </form>
    <Status resource={directory} loading="Loading study groups…" />
    {directory.items?.length === 0 && <div className="study-empty" role="status">
      <h2>{query ? 'No matching groups' : own ? 'You haven’t joined a group yet' : 'Start a study group'}</h2>
      <p>{query ? 'Try a shorter subject or group name.' : own ? 'Use Find groups to look for a subject or exam.' : 'Choose a subject and tell classmates what you want to work on together.'}</p>
    </div>}
    <div className="trust-list">
      {directory.items?.slice(0, pageSize).map(group => <article className="trust-card" key={group.id}>
        <header><h2><button type="button" className="text-button study-title" onClick={() => onOpen(group.id)}>{group.name}</button></h2>
          <span className="trust-pill">{group.approval_required ? 'Approval required' : 'Open to join'}</span></header>
        <GroupSummary group={group} />
        {group.membership && <small>{group.membership === 'pending' ? 'Request pending' : 'Joined'}</small>}
      </article>)}
    </div>
    <Pagination label="Study group pages" items={directory.items} page={page} setPage={setPage} />
  </section>;
}
