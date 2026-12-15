import React, { useEffect, useState } from 'react';
import { ArrowRight, Globe2, MessageCircle } from 'lucide-react';
import { supabase } from './community';
import { roomById } from './rooms';
import { ShareDiscussion } from './sharing.jsx';
import { createWorldQuestionApi } from './world-question-api';
import './world-question.css';

export const worldQuestionApi = createWorldQuestionApi(supabase);

export function WorldQuestion({ member, admin, revision, onOpen, onExplore, onSignIn, onClear }) {
  const [result, setResult] = useState({ loading: false, question: null });
  const [retry, setRetry] = useState(0);
  const [clearing, setClearing] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    if (!member) {
      setResult({ loading: false, question: null });
      return;
    }
    let active = true;
    setResult({ loading: true });
    worldQuestionApi.current()
      .then(question => { if (active) setResult({ loading: false, question }); })
      .catch(() => { if (active) setResult({ loading: false, error: true }); });
    return () => { active = false; };
  }, [member, revision, retry]);

  const { question, loading, error } = result;
  async function clearFeature() {
    if (clearing) return;
    setClearing(true);
    setActionError('');
    try {
      await onClear();
      setResult({ loading: false, question: null });
    } catch {
      setActionError('Could not remove the featured discussion. Try again.');
    } finally {
      setClearing(false);
    }
  }
  return <section className="world-question" aria-labelledby="world-question-title">
    <div className="world-question-identity">
      <span className="world-question-symbol"><Globe2 size={22} aria-hidden="true" /></span>
      <div>
        <span className="world-question-eyebrow">A conversation across borders</span>
        <h2 id="world-question-title">Ask the World</h2>
      </div>
    </div>

    {!member ? <>
      <p>One question, different perspectives. Join students sharing what life and education are like around the world.</p>
      <button type="button" className="primary" onClick={onSignIn}>Join the conversation <ArrowRight size={16} /></button>
    </> : loading ? <p className="world-question-status" role="status">Finding the featured discussion…</p>
      : error ? <div className="world-question-status" role="alert">Couldn’t load the featured discussion. <button className="text-button" onClick={() => setRetry(n => n + 1)}>Try again</button></div>
      : question ? <>
        <span className="world-question-label">Featured community question · {roomById[question.room_id]?.name ?? 'Posts'}</span>
        <h3>{question.title?.trim() || question.excerpt?.split('\n')[0].slice(0,140) || 'A question from Interoom'}</h3>
        {question.title?.trim() && question.excerpt && <p className="world-question-excerpt">{question.excerpt}</p>}
        <div className="world-question-actions">
          <button className="primary" type="button" onClick={() => onOpen(question)}>
            <MessageCircle size={16} aria-hidden="true" /> Join the discussion
          </button>
          <ShareDiscussion post={{ id: question.post_id, room_id: question.room_id, title: question.title }} />
          {admin && <button className="text-button" disabled={clearing} onClick={clearFeature}>
            {clearing ? 'Removing…' : 'Remove feature'}
          </button>}
        </div>
        {actionError && <p className="error" role="alert">{actionError}</p>}
      </> : <>
        <p>What's one thing students in other countries might find surprising about your school?</p>
        <div className="world-question-actions">
          <button className="primary" onClick={onExplore} type="button">Explore Culture Exchange <ArrowRight size={16}/></button>
        </div>
        {admin && <p className="world-question-admin-note">To feature a question, open any public discussion and select “Feature in Ask the World.”</p>}
      </>}
  </section>;
}
