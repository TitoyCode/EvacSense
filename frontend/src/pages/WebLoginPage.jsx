import React, { useState } from 'react';
import { Smartphone } from 'lucide-react';
import AuthLayout from '../components/AuthLayout';
import LoginForm from '../components/LoginForm';
import GoogleSignIn from '../components/GoogleSignIn';
import PlatformAuthenticator from '../components/PlatformAuthenticator';
import { apiRequest } from '../lib/api';
import { ANDROID_DOWNLOAD_URL, CAMPUS_PATH, HOSTED_BUILD } from '../config';

const getChallenge = () => apiRequest('/auth/google-challenge');
const roles = ['Student', 'Teacher', 'Drill Coordinator'];
const emptyForm = { role: 'Student', id: '', name: '', email: '', password: '' };

export default function WebLoginPage({ campus, onLoginSuccess, navigate }) {
  const [register, setRegister] = useState(() => window.location.hash === '#register');
  const [verifyIdentity, setVerifyIdentity] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [factor, setFactor] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const canRequest = !campus?.manualAccounts && (campus?.registration ?? Boolean(campus?.google || campus?.demoAuth));

  function accept(result) {
    if (result.user.role === 'Student') {
      setSuccess('Your campus account is active. Sign in to the EvacSense Android app with this account.');
      return;
    }
    onLoginSuccess(result.session.token, result.user);
  }

  async function googleLogin(credential) {
    setSuccess('');
    const result = await apiRequest('/auth/google', '', { method: 'POST', body: JSON.stringify({ credential }) });
    if (result.mfaRequired) setFactor(result);
    else accept(result);
  }

  async function login(email, password) {
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      accept(await apiRequest('/auth/login', '', { method: 'POST', body: JSON.stringify({ email, password }) }));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLoading(false);
    }
  }

  async function requestAccess(credential) {
    const result = await apiRequest('/auth/google-registration', '', {
      method: 'POST',
      body: JSON.stringify({ credential, id: form.id.trim(), role: form.role }),
    });
    setSuccess(result.message);
    setVerifyIdentity(false);
  }

  async function submitRegistration(event) {
    event.preventDefault();
    setError('');
    if (campus.google) { setVerifyIdentity(true); return; }
    setLoading(true);
    try {
      const student = form.role === 'Student';
      let deviceId = localStorage.getItem('evacsense_device');
      if (!deviceId) {
        deviceId = `WEB-${crypto.randomUUID()}`;
        localStorage.setItem('evacsense_device', deviceId);
      }
      const result = await apiRequest(`/auth/register/${student ? 'student' : 'staff'}`, '', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim(), email: form.email.trim().toLowerCase(), password: form.password,
          [student ? 'studentId' : 'employeeId']: form.id.trim(),
          ...(!student ? { role: form.role } : {}), deviceId,
        }),
      });
      setSuccess(typeof result.message === 'string' ? result.message : 'Registration submitted.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLoading(false);
    }
  }

  function switchView(next) {
    setRegister(next);
    setVerifyIdentity(false);
    setError('');
    setSuccess('');
    setForm(emptyForm);
    window.history.replaceState(null, '', window.location.pathname + window.location.search + (next ? '#register' : ''));
  }

  const change = field => event => setForm(current => ({ ...current, [field]: event.target.value }));
  const showingRegistration = register && canRequest;
  if (factor) return <AuthLayout><PlatformAuthenticator pending={factor}
    onVerified={accept} onCancel={() => setFactor(null)} /></AuthLayout>;
  return <AuthLayout>
    <span className="eyebrow">{campus?.name || 'EvacSense'}</span>
    <h2>{showingRegistration ? 'Request campus access' : 'Sign in to EvacSense'}</h2>
    <p className="auth-intro">{showingRegistration
      ? 'Choose your role and enter your campus ID. A campus administrator reviews access requests.'
      : campus?.manualAccounts ? 'Use the campus email and password issued by your administrator.' : 'Sign in to open your workspace.'}</p>
    {campus && !campus.google && !campus.demoAuth && !campus.manualAccounts && <div className="notice warning" role="status">
      {campus.unavailable ? campus.message || 'The campus server is unavailable.' : 'Google sign-in is awaiting configuration by the setup team.'}
    </div>}
    {showingRegistration ? <>
      {success ? <div className="notice success" role="status">{success}</div> : verifyIdentity ? <>
        <p className="field-help">Verify your institutional Google account to submit your request as {form.role}.</p>
        <GoogleSignIn challenge={getChallenge} onCredential={requestAccess} />
        <button className="auth-recovery" type="button" onClick={() => setVerifyIdentity(false)}>Edit request</button>
      </> : <form onSubmit={submitRegistration}>
        {error && <div className="notice error" role="alert">{error}</div>}
        <label>Role<select value={form.role} onChange={change('role')} disabled={loading}>
          {roles.map(role => <option key={role}>{role}</option>)}
        </select></label>
        <label>{form.role === 'Student' ? 'Student ID' : 'Employee ID'}
          <input required value={form.id} onChange={change('id')} disabled={loading}
            autoComplete="off" maxLength={64} pattern="[a-zA-Z0-9_\-]+" />
        </label>
        {!campus.google && <>
          <label>Full name<input required value={form.name} onChange={change('name')} disabled={loading} autoComplete="name" /></label>
          <label>Institutional email<input type="email" required value={form.email} onChange={change('email')} disabled={loading} autoComplete="email" /></label>
          <label>Password<input type="password" required value={form.password} onChange={change('password')} disabled={loading} autoComplete="new-password" /></label>
        </>}
        <button className="button primary" disabled={loading}>{loading ? 'Submitting…' : campus.google ? 'Continue to Google verification' : 'Submit registration'}</button>
      </form>}
      <div className="auth-switch"><button onClick={() => switchView(false)} disabled={loading}>Return to sign-in</button></div>
    </> : <>
      {success && <div className="notice success" role="status">{success}</div>}
      {campus?.google && <GoogleSignIn challenge={getChallenge} onCredential={googleLogin} />}
      {(campus?.manualAccounts || campus?.demoAuth) && <LoginForm onSubmit={login} loading={loading} errorMessage={error} />}
      {canRequest && <div className="auth-switch"><button onClick={() => switchView(true)}>Request campus access</button></div>}
      {HOSTED_BUILD && campus?.google && !campus.managed &&
        <p className="field-help">Campus members should use the sign-in link provided by their university.</p>}
      {campus?.manualAccounts && window.location.pathname.replace(/\/$/, '') === `${CAMPUS_PATH}/setup` &&
        <a className="auth-recovery" href="/setup">System Admin sign-in</a>}
      {campus?.demoAuth && <button className="auth-recovery" onClick={() => navigate('recovery')}>Forgot your password?</button>}
    </>}
    <div className="auth-mobile"><Smartphone size={16} /><p>Students sign in to the Android app for navigation and drill check-in. {ANDROID_DOWNLOAD_URL
      ? <a href={ANDROID_DOWNLOAD_URL} download>Download for Android</a>
      : 'Get the app from your campus coordinator.'}</p></div>
  </AuthLayout>;
}
