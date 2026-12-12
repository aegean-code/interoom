import React from 'react';
import { Check, MessageCircle, UserPlus } from 'lucide-react';

// Both surfaces receive the same viewer-specific permissions from Supabase.
export function MemberActions({ person, pending, onFriend, onMessage }) {
  if (person.relationship === 'self') return null;
  return <>
    {person.relationship === 'none' && person.allow_requests && <button type="button" className="primary" disabled={pending} onClick={() => onFriend('request')}><UserPlus size={15} /> Add friend</button>}
    {person.relationship === 'incoming' && <>
      <button type="button" className="primary" disabled={pending} onClick={() => onFriend('accept')}><Check size={15} /> Accept request</button>
      <button type="button" className="text-button" disabled={pending} onClick={() => onFriend('decline')}>Decline</button>
    </>}
    {person.relationship === 'outgoing' && <>
      <span className="member-pending">Request sent</span>
      <button type="button" className="text-button" disabled={pending} onClick={() => onFriend('cancel')}>Cancel request</button>
    </>}
    {person.can_message && <button type="button" className="account" disabled={pending} onClick={onMessage}><MessageCircle size={15} /> Message</button>}
  </>;
}
