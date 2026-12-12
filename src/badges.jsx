import React, { useCallback, useState } from 'react';
import { Award, GraduationCap, ShieldCheck } from 'lucide-react';
import { Status, useAction, useResource } from './async-ui';
import { supabase } from './community';
import { ReputationStats } from './reputation.jsx';
import { trustError } from './trust-api';

const definitions = {
  verified_student: ['Verified student', ShieldCheck],
  school_ambassador: ['School ambassador', GraduationCap],
  founding_member: ['Founding Member', Award],
  community_contributor: ['Community Contributor', Award],
  early_supporter: ['Early Supporter', Award],
};
const managed = ['community_contributor', 'early_supporter'];

async function request(name, args) {
  const result = await supabase.rpc(name, args);
  if (result.error) throw result.error;
  return result.data;
}

export function MemberBadges({ badges, achievementsOnly = false, skipVerified = false }) {
  const displayed = (badges ?? []).filter(badge => definitions[badge]
    && (!achievementsOnly || !['verified_student', 'school_ambassador'].includes(badge))
    && (!skipVerified || badge !== 'verified_student'));
  if (!displayed.length) return null;
  return <ul className="member-badges" aria-label="Member badges">
    {displayed.map(badge => {
      const [label, Icon] = definitions[badge];
      return <li key={badge} className={badge === 'school_ambassador' ? 'member-badge ambassador-award' : 'member-badge'}><Icon size={13} aria-hidden="true" />{label}</li>;
    })}
  </ul>;
}

export function ProfileBadges({ badges }) {
  return <section className="profile-badges" aria-label="Earned badges">
    <h3>Badges</h3>
    {badges?.length ? <MemberBadges badges={badges} /> : <p>{badges ? 'No badges earned yet.' : 'Badges are currently unavailable.'}</p>}
  </section>;
}

export function AccountBadges({ userId, children }) {
  const load = useCallback(() => request('member_mini_profile', { target_member: userId }), [userId]);
  const { items } = useResource(load);
  return <section className="profile-badges" aria-label="Earned badges">
    <h3>Badges</h3>
    {children}
    <MemberBadges badges={items?.badges} achievementsOnly />
    <ReputationStats own summary={items?.reputation} />
  </section>;
}

function badgeError(error) {
  return error?.code === '22023' ? error.message : trustError(error);
}

export function BadgeSettings() {
  const [open, setOpen] = useState(false);
  return <details className="trust-card" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Badge eligibility</summary>
    {open && <BadgePolicy />}
  </details>;
}

function BadgePolicy() {
  const load = useCallback(() => request('badge_admin_overview'), []);
  const resource = useResource(load);
  const [cutoff, setCutoff] = useState(null);
  const [saved, setSaved] = useState(false);
  const { run, pending, error } = useAction();
  const policy = resource.items;
  return <>
    <Status resource={resource} />
    {policy && <>
      <p>{policy.founding_slots} of 100 Founding Member places awarded. Existing eligible students are ordered by recorded verification time. New eligible approvals fill the remaining places.</p>
      <form className="trust-form" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          await request('badge_set_cutoff', { cutoff });
          await resource.refresh();
          setCutoff(null);
          setSaved(true);
        }, badgeError);
      }}>
        <p>Early Supporter is awarded by an administrator to an eligible member who registered before the chosen date at midnight UTC. The first award locks the cutoff.</p>
        <label>Early Supporter cutoff
          <input type="date" required value={cutoff ?? policy.cutoff ?? ''} disabled={pending || policy.cutoff_locked}
            onChange={event => { setCutoff(event.target.value); setSaved(false); }} />
        </label>
        {!policy.cutoff_locked && <button className="account" disabled={pending || !cutoff || cutoff === policy.cutoff}>Save cutoff</button>}
        {saved && <p role="status">Cutoff saved.</p>}
      </form>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

export function BadgeManagement({ target }) {
  const load = useCallback(() => request('badge_admin_overview', { target }), [target]);
  const resource = useResource(load);
  const [badge, setBadge] = useState(managed[0]);
  const [reason, setReason] = useState('');
  const { run, pending, error } = useAction();
  const policy = resource.items;
  const awarded = policy?.badges.includes(badge);
  const allowed = awarded || (policy?.eligible && (badge !== 'early_supporter' || policy.early_eligible));

  return <section className="profile-badges" aria-label="Manage earned badges">
    <h3>Manage earned badges</h3>
    <Status resource={resource} />
    {policy && <>
      <MemberBadges badges={policy.badges} />
      <form className="trust-form" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          await request('badge_admin_change', { target, badge_name: badge, award: !awarded, reason: reason.trim() });
          setReason('');
          await resource.refresh();
        }, badgeError);
      }}>
        <label>Badge<select value={badge} disabled={pending} onChange={event => { setBadge(event.target.value); setReason(''); }}>
          {managed.map(value => <option key={value} value={value}>{definitions[value][0]}</option>)}
        </select></label>
        {badge === 'early_supporter' && !policy.early_eligible && <p>{policy.cutoff ? 'This account was registered after the cutoff.' : 'An administrator must set the cutoff in Badge eligibility.'}</p>}
        {allowed && <label>Audit reason<input required minLength={8} maxLength={250} value={reason} disabled={pending}
          onChange={event => setReason(event.target.value)} /></label>}
        <button className="account" disabled={pending || !allowed || reason.trim().length < 8}>
          {pending ? 'Saving…' : awarded ? 'Revoke badge' : 'Award badge'}
        </button>
      </form>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
