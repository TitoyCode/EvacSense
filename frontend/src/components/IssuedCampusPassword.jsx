import React from 'react';

export default function IssuedCampusPassword({ email, password, onDismiss }) {
  return <section className="panel padded" aria-label="Issued campus password">
    <div className="section-heading"><div><h2>Campus password issued</h2><p>Share this password privately with {email}. You can issue a replacement from the roster.</p></div>
      <button type="button" className="button compact" onClick={onDismiss}>Dismiss</button></div>
    <label>Campus password<input readOnly value={password} autoComplete="off" onFocus={event => event.target.select()} /></label>
  </section>;
}
