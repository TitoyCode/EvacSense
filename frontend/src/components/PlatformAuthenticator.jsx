import React, { useState } from 'react';
import { apiRequest } from '../lib/api';

export default function PlatformAuthenticator({ pending, onVerified, onCancel }) {
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [enrolled, setEnrolled] = useState(null);

  async function verify(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await apiRequest('/auth/platform-mfa', '', {
        method: 'POST', body: JSON.stringify({ challenge: pending.challenge, code }),
      });
      setCode('');
      if (result.recoveryCodes?.length) setEnrolled(result);
      else onVerified(result);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  if (enrolled) return <>
    <span className="eyebrow">System Admin</span>
    <h2>Save your recovery codes</h2>
    <p className="auth-intro">Each code works once. Save them somewhere private so you can sign in if you lose your authenticator.</p>
    <ul className="recovery-codes">{enrolled.recoveryCodes.map(value => <li key={value}><code>{value}</code></li>)}</ul>
    <button type="button" className="button primary" onClick={() => onVerified(enrolled)}>Continue to setup</button>
  </>;

  return <>
    <span className="eyebrow">System Admin</span>
    <h2>{pending.setupKey ? 'Set up your authenticator' : 'Verify your sign-in'}</h2>
    <p className="auth-intro">{pending.setupKey
      ? 'Add a time-based account named EvacSense in your authenticator app using this setup key, then enter its six-digit code.'
      : recovery ? 'Enter one of the recovery codes you saved during setup.' : 'Enter the six-digit code from your authenticator app.'}</p>
    <form onSubmit={verify}>
      {error && <div className="notice error" role="alert">{error}</div>}
      {pending.setupKey && <label>Authenticator setup key<input value={pending.setupKey} readOnly autoComplete="off"
        onFocus={event => event.target.select()} /></label>}
      <label>{recovery ? 'Recovery code' : 'Authenticator code'}<input value={code} onChange={event => setCode(event.target.value)}
        inputMode={recovery ? 'text' : 'numeric'} autoComplete={recovery ? 'off' : 'one-time-code'}
        pattern={recovery ? undefined : '[0-9]{6}'} maxLength={recovery ? 60 : 6} required disabled={busy} /></label>
      <button className="button primary" disabled={busy}>{busy ? 'Verifying…' : 'Verify and sign in'}</button>
    </form>
    {!pending.setupKey && <button type="button" className="auth-recovery" disabled={busy}
      onClick={() => { setRecovery(!recovery); setCode(''); setError(''); }}>
      {recovery ? 'Use an authenticator code' : 'Use a recovery code'}</button>}
    <button type="button" className="auth-recovery" disabled={busy} onClick={onCancel}>Return to Google sign-in</button>
  </>;
}
