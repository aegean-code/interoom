import React, { useState } from 'react';
import { Check, Share2 } from 'lucide-react';
import { discussionUrl } from './sharing';

export function ShareDiscussion({ post }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function share() {
    if (busy) return;
    const url = discussionUrl(post);
    if (!url) return;
    setBusy(true);
    setStatus('');
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: post.title || 'Interoom discussion', url });
        setStatus('Shared');
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setStatus('Link copied');
      } else {
        setStatus('Copy not supported');
      }
    } catch (error) {
      if (error?.name !== 'AbortError') {
        try {
          await navigator.clipboard.writeText(url);
          setStatus('Link copied');
        } catch {
          setStatus('Copy unavailable');
        }
      }
    } finally {
      setBusy(false);
    }
  }
  return <button type="button" className="discussion-share" disabled={busy}
    onClick={share} aria-label={status || 'Share discussion'}>
    {status === 'Link copied' || status === 'Shared'
      ? <Check size={17} aria-hidden="true" />
      : <Share2 size={17} aria-hidden="true" />}
    {status || 'Share'}
  </button>;
}
