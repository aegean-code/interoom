import React from 'react';
import { Award } from 'lucide-react';
import { reputationTier, reputationTotals } from './reputation.js';

export function ReputationStats({ summary, compact = false }) {
  if (!summary) return null;
  const { posts, replies, reputation } = reputationTotals(summary);
  const tier = reputationTier(reputation);
  return <div className={`reputation-stats${compact ? ' reputation-compact' : ''}`}
    aria-label={`${tier} member, ${posts} posts, ${replies} replies, ${reputation} reputation points`}>
    <span className={`reputation-tier reputation-${tier.toLowerCase()}`}><Award size={13} aria-hidden="true" /> {tier}</span>
    <span>Posts <strong>{posts}</strong></span>
    <span>Replies <strong>{replies}</strong></span>
    <span>Reputation <strong>{reputation}</strong></span>
    {!compact && <small className="reputation-explanation">Earn 2 points when another student likes one of your public posts. Posting itself does not award points.</small>}
  </div>;
}
