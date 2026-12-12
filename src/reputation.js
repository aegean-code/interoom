// A deliberately small recognition system: no posting streaks, downvotes, or
// points for raw post volume. Reputation comes from other students' likes.
export function reputationTier(points) {
  const total = Number.isFinite(Number(points)) ? Math.max(0, Number(points)) : 0;
  if (total >= 100) return 'Platinum';
  if (total >= 40) return 'Gold';
  if (total >= 10) return 'Silver';
  return 'Bronze';
}

export function reputationTotals(summary = {}) {
  return {
    posts: Math.max(0, Number(summary.posts) || 0),
    replies: Math.max(0, Number(summary.replies) || 0),
    reputation: Math.max(0, Number(summary.reputation) || 0),
  };
}

// Start with the actual score. A lost and restored like must not celebrate
// the same tier again while this profile is on screen.
export function reputationChange(previous, best, score) {
  return {
    changed: previous != null && score !== previous,
    promoted: best != null && score > best && reputationTier(score) !== reputationTier(best),
    best: Math.max(best ?? score, score),
  };
}
