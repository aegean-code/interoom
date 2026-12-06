import React, { useCallback, useState } from 'react';
import { Status, useAction, useResource } from './async-ui';
import { supabase } from './community';
import { invitationLink } from './invitations';

export function InvitationDashboard({ admin }) {
  const load = useCallback(async signal => {
    const dashboard = await supabase.rpc('member_invitation_dashboard').abortSignal(signal);
    if (dashboard.error) throw dashboard.error;
    return dashboard.data;
  }, []);
  const dashboard = useResource(load);
  const review = useAction();
  const [summary, setSummary] = useState(null);
  const [copied, setCopied] = useState(false);
  const { run, pending, error } = useAction();
  const link = dashboard.items && invitationLink(dashboard.items.code, window.location);

  return <div className="dialog-form">
    <Status resource={dashboard} loading="Loading your invitation…" />
    {link && <>
      <label>Your invitation link<input readOnly value={link} onFocus={event => event.currentTarget.select()} /></label>
      <div className="dialog-actions">
        <button type="button" className="primary" disabled={pending} onClick={() => run(async () => {
          await navigator.clipboard.writeText(link);
          setCopied(true);
        }, 'Select the invitation link to copy it manually.')}>Copy link</button>
        {navigator.share && <button type="button" className="text-button" disabled={pending} onClick={() => run(async () => {
          try { await navigator.share({ title: 'Join Interoom', url: link }); }
          catch (cause) { if (cause.name !== 'AbortError') throw cause; }
        }, 'Sharing is unavailable. You can copy the link instead.')}>Share link</button>}
      </div>
      {copied && <p role="status">Invitation link copied.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <p><strong>{dashboard.items.successful}</strong> successful {dashboard.items.successful === 1 ? 'referral' : 'referrals'}</p>
      <small>A referral counts once the student finishes registration and earns Verified Student status. The dashboard shows totals only.</small>
    </>}
    {admin && <>
      <button type="button" className="text-button" disabled={review.pending} onClick={() => review.run(async () => {
        const { data, error } = await supabase.rpc('member_invitation_admin_summary');
        if (error) throw error;
        setSummary(data);
      })}>View platform referral totals</button>
      {review.error && <p className="error" role="alert">{review.error}</p>}
      {summary && <p role="status">{summary.registrations} referred registrations · {summary.successful} verified</p>}
    </>}
  </div>;
}
