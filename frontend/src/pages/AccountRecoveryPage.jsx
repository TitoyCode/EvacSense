import React, { useState } from 'react';
import AuthLayout from '../components/AuthLayout';
import { apiRequest } from '../lib/api';

export default function AccountRecoveryPage({ navigate }) {
  const [email, setEmail] = useState(''), [loading, setLoading] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const submit = async e => {
    e.preventDefault(); setLoading(true); setError('');
    try { const result = await apiRequest('/auth/recovery', '', { method: 'POST', body: JSON.stringify({ email: email.trim().toLowerCase() }) }); setMessage(result.message); }
    catch (err) { setError(err.message); } finally { setLoading(false); }
  };
  return <AuthLayout><span className="eyebrow">ACCOUNT SUPPORT</span><h2>Recover your access.</h2><p className="auth-intro">Enter your institutional email to request account recovery.</p>{message ? <div className="notice success" role="status">{message}</div> : <form onSubmit={submit}>{error && <div className="notice error" role="alert">{error}</div>}<label htmlFor="recovery-email">Institutional email<input id="recovery-email" type="email" autoComplete="email" placeholder="you@university.edu" value={email} onChange={e => setEmail(e.target.value)} disabled={loading} required /></label><button className="button primary" disabled={loading}>{loading ? 'Submitting…' : 'Request recovery'}</button></form>}<div className="auth-switch"><button onClick={() => navigate('login')}>← Return to sign in</button></div></AuthLayout>;
}
