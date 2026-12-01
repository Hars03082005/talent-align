import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabaseCandidate } from './supabaseCandidate';

export function SupabaseSignIn() {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);

  async function sendLink() {
    if (!supabaseCandidate) {
      setStatus('Sign-in is unavailable.');
      return;
    }
    setSending(true);
    setStatus('');
    try {
      const { error } = await supabaseCandidate.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: location.origin + '/jobs' },
      });
      setStatus(error ? 'Could not send a sign-in link. Try again.' : 'Open the link in your email using this browser.');
    } catch {
      setStatus('Could not send a sign-in link. Try again.');
    } finally {
      setSending(false);
    }
  }

  return <section className="panel form-panel">
    <h1>Sign in to TalentAlign</h1>
    <form onSubmit={event => { event.preventDefault(); if (!sending && email.trim()) void sendLink(); }}>
      <label htmlFor="candidate-email">Email address</label>
      <input id="candidate-email" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required />
      <button className="button primary" disabled={sending || !email.trim()}>{sending ? 'Sending…' : 'Send sign-in link'}</button>
    </form>
    {status && <p role="status">{status}</p>}
    <Link to="/jobs">Browse jobs</Link>
  </section>;
}
