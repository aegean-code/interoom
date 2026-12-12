import React, { useLayoutEffect, useRef, useState } from 'react';
import { Award } from 'lucide-react';
import { reputationChange, reputationTier, reputationTotals } from './reputation.js';
import { motionAllowed } from './motion';

export function ReputationStats({ summary, compact = false, own = false }) {
  const { posts, replies, reputation } = reputationTotals(summary);
  const tier = reputationTier(reputation);
  const history = useRef({});
  const [feedback, setFeedback] = useState(null);
  const score = summary ? reputation : null;

  useLayoutEffect(() => {
    if (score === null) return;
    const { changed, promoted, best } = reputationChange(history.current.previous, history.current.best, score);
    history.current = { previous: score, best };
    if (!changed || !motionAllowed()) return;
    setFeedback(own && promoted ? 'tier' : 'score');
  }, [score, own]);

  if (!summary) return null;
  return <div className={`reputation-stats${compact ? ' reputation-compact' : ''}`}
    role="group" aria-label="Public contributions" data-feedback={feedback}
    onAnimationEnd={event => {
      if (event.animationName === 'tier-award' || feedback === 'score') setFeedback(null);
    }}>
    <span className={`reputation-tier reputation-${tier.toLowerCase()}`}><Award size={16} aria-hidden="true" /> {tier}</span>
    <span><strong>{posts}</strong> {posts === 1 ? 'post' : 'posts'}</span>
    <span><strong>{replies}</strong> {replies === 1 ? 'reply' : 'replies'}</span>
    <span className="reputation-score" aria-live={own ? 'polite' : undefined}>
      <strong key={score}>{score}</strong> reputation {compact ? 'pts' : 'points'}
      {feedback === 'tier' && <span className="sr-only"> · Reached {tier}</span>}
    </span>
    {!compact && <details className="reputation-explanation">
      <summary>How reputation works</summary>
      <p>Each other member’s like on a public post adds 2 points. Removing that like removes the points. Posting, replying and private discussions earn no points.</p>
      <p>Bronze starts at 0, Silver at 10, Gold at 40 and Platinum at 100 points.</p>
    </details>}
  </div>;
}
