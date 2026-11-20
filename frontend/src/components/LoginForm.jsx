import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export default function LoginForm({ onSubmit, loading, errorMessage }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [show, setShow] = useState(false);
  const submit = e => {
    e.preventDefault();
    const normalized = email.trim().toLowerCase();
    onSubmit(normalized, password);
  };
  return <form onSubmit={submit}>{errorMessage && <div className="notice error" role="alert">{errorMessage}</div>}<label htmlFor="email">Email address<input id="email" autoComplete="username" type="email" value={email} onChange={e => setEmail(e.target.value)} disabled={loading} required /></label><label htmlFor="password">Password<div className="password-field"><input id="password" autoComplete="current-password" type={show ? 'text' : 'password'} placeholder="Enter your password" value={password} onChange={e => setPassword(e.target.value)} disabled={loading} required /><button type="button" className="icon-button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(v => !v)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label><button className="button primary" disabled={loading}>{loading ? 'Signing in…' : 'Sign in to workspace'}</button></form>;
}
