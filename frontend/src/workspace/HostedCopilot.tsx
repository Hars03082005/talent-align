import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { AIChatOutput } from '../types';
import { supabaseCandidate, supabaseEnabled } from './supabaseCandidate';

export function HostedCopilot({ signedIn }: { signedIn: boolean }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AIChatOutput | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function ask() {
    setLoading(true);
    setAnswer(null);
    setError('');
    try {
      const payload = { message: question.trim() };
      if (supabaseEnabled && supabaseCandidate) {
        const { data } = await supabaseCandidate.auth.getSession();
        if (!data.session) throw new Error('Sign-in required.');
        const response = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
          body: JSON.stringify(payload),
        });
        if (response.status === 401) {
          setError('Your sign-in expired. Sign in again to use Copilot.');
          return;
        }
        if (!response.ok) throw new Error('Copilot unavailable.');
        setAnswer(await response.json());
      } else {
        setAnswer(await api.sendAIChat(payload));
      }
    } catch {
      setError('Copilot is currently unavailable. You can still use role matches, skill gaps, and roadmaps.');
    } finally {
      setLoading(false);
    }
  }

  return <section className="panel">
    <h1>Career Copilot</h1>
    {!signedIn ? (supabaseEnabled ? <Link to="/signin">Sign in to use Copilot</Link> : <a href="/signin-with-chatgpt" target="_top">Sign in to use Copilot</a>) : <form onSubmit={event => { event.preventDefault(); if (!loading && question.trim()) void ask(); }}>
      <label htmlFor="copilot-question">Ask about a role, resume, learning roadmap, or current jobs</label>
      <textarea id="copilot-question" value={question} maxLength={2000} onChange={event => setQuestion(event.target.value)} />
      <button type="submit" className="button primary" disabled={loading || !question.trim()}>{loading ? 'Checking evidence…' : 'Ask Copilot'}</button>
    </form>}
    {error && <p role="status">{error}</p>}
    {answer && <div aria-live="polite">
      {answer.active_agent && <h2>{answer.active_agent}</h2>}
      <p>{answer.validation_passed ? 'Validation passed' : 'Validation did not pass'}{answer.fallback_used ? ' · Deterministic fallback used' : ''}</p>
      <p style={{ whiteSpace: 'pre-wrap' }}>{answer.answer}</p>
      {answer.tools_used.length > 0 && <p>Tools used · {answer.tools_used.join(', ')}</p>}
      {answer.citations.length > 0 && <ul>{answer.citations.map((citation, index) => <li key={index}>{citation}</li>)}</ul>}
    </div>}
  </section>;
}
