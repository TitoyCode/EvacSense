import React, { useState } from 'react';
import { apiRequest } from '../lib/api';

export default function AccountPasswordPanel({ token, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);

  async function changePassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const { currentPassword, newPassword, confirmation } = Object.fromEntries(new FormData(form));
    if (newPassword !== confirmation) { setStatus({ error: true, text: 'The new passwords do not match.' }); return; }
    setBusy(true);
    setStatus(null);
    try {
      const result = await apiRequest('/auth/password', token, { method: 'PUT', body: JSON.stringify({ currentPassword, newPassword }) });
      onChanged(result.session.token, result.user);
      form.reset();
      setStatus({ text: 'Password changed. Your other sessions have been signed out.' });
    } catch (error) { setStatus({ error: true, text: error.message }); }
    finally { setBusy(false); }
  }

  return <section className="panel padded">
    <div className="section-heading"><div><h2>Change campus password</h2><p>Use your current password or the password issued by your campus administrator.</p></div></div>
    <form className="campus-form" onSubmit={changePassword}>
      <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" required maxLength={256} /></label>
      <label>New password<input name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
      <label>Confirm new password<input name="confirmation" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
      <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
    </form>
    {status && <p className={`notice ${status.error ? 'error' : 'success'}`} role={status.error ? 'alert' : 'status'}>{status.text}</p>}
  </section>;
}
