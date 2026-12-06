import React, { useEffect, useId, useState } from 'react';
import { useAction } from './async-ui';
import { readPoll, voteOnPoll } from './community';

const durationLabels = [[1, '1 hour'], [24, '1 day'], [72, '3 days'], [168, '7 days']];
export const newPoll = () => ({ options: ['', ''], duration: 24 });

export function PollFields({ poll, change, disabled }) {
  function changeOption(index, value) {
    change({ ...poll, options: poll.options.map((option, position) => position === index ? value : option) });
  }

  return <fieldset className="poll-fields" disabled={disabled}>
    <legend>Poll answers</legend>
    {poll.options.map((option, index) => <div className="poll-option-edit" key={index}>
      <label>Option {index + 1}<input required maxLength={100} value={option} onChange={event => changeOption(index, event.target.value)} /></label>
      {poll.options.length > 2 && <button type="button" className="text-button" aria-label={`Remove option ${index + 1}`}
        onClick={() => change({ ...poll, options: poll.options.filter((_, position) => position !== index) })}>Remove</button>}
    </div>)}
    {poll.options.length < 6 && <button type="button" className="text-button"
      onClick={() => change({ ...poll, options: [...poll.options, ''] })}>Add an option</button>}
    <label>Poll duration<select value={poll.duration} onChange={event => change({ ...poll, duration: Number(event.target.value) })}>
      {durationLabels.map(([hours, label]) => <option value={hours} key={hours}>{label}</option>)}
    </select></label>
    <small>Results are visible after voting or when the poll closes.</small>
  </fieldset>;
}

export function PostPoll({ postId, poll, onUpdate }) {
  const name = useId();
  const [selected, setSelected] = useState(null);
  const [expired, setExpired] = useState(false);
  const { run, pending, error } = useAction();
  const closesAt = new Date(poll.closes_at);
  const option = selected ?? poll.choice;
  const total = poll.counts?.reduce((sum, votes) => sum + votes, 0);

  useEffect(() => {
    if (poll.closed) return;
    let active = true;
    const timeout = setTimeout(async () => {
      if (!active) return;
      setExpired(true);
      try {
        const state = await readPoll(postId);
        if (active && state?.closed) onUpdate(state);
      } catch { /* Refresh the feed to retry. The server enforces the deadline. */ }
    }, Math.max(0, Date.parse(poll.closes_at) - Date.now() + 500));
    return () => { active = false; clearTimeout(timeout); };
  }, [poll.closed, poll.closes_at, postId, onUpdate]);

  return <section className="post-poll" aria-label="Poll">
    <p className="poll-status" role="status">{poll.closed ? 'Poll closed' : expired ? 'Updating results…' : `Closes ${closesAt.toLocaleString()}`}{total != null && ` · ${total} ${total === 1 ? 'vote' : 'votes'}`}</p>
    <fieldset className="poll-fields" disabled={pending || poll.closed || expired}>
      <legend className="sr-only">Choose an answer</legend>
      {poll.options.map((label, index) => <label key={index} className="poll-answer">
        <input type="radio" name={name} checked={option === index + 1} onChange={() => setSelected(index + 1)} />
        <span>{label}</span>
        {poll.counts && <strong>{poll.counts[index]}</strong>}
      </label>)}
    </fieldset>
    {!poll.closed && !expired && <>
      <button type="button" className="text-button" disabled={pending || option == null || option === poll.choice}
        onClick={() => run(async () => {
          onUpdate(await voteOnPoll(postId, option));
          setSelected(null);
        }, 'Couldn’t save your vote. Refresh the poll and try again.')}>{poll.choice ? 'Change vote' : 'Vote'}</button>
      {total == null && <small>Results appear after you vote or the poll closes.</small>}
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
