import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { apiRequest } from '../lib/api';
import WebLoginPage from './WebLoginPage';

jest.mock('../lib/api');
jest.mock('../components/GoogleSignIn', () =>
  ({ onCredential }) => <button onClick={() => onCredential('verified-credential')}>Google verification</button>);

test('Google registration is available without demo mode and sends a pending student request', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const signedIn = jest.fn();
  apiRequest.mockResolvedValue({ message: 'Your campus administrator will review the request.' });
  const button = text => [...host.querySelectorAll('button')].find(item => item.textContent === text);
  try {
    await act(async () => root.render(<WebLoginPage campus={{ google: true, demoAuth: false, registration: true }}
      navigate={jest.fn()} onLoginSuccess={signedIn} />));
    await act(async () => button('Request campus access').click());
    expect([...host.querySelector('select').options].map(option => option.value))
      .toEqual(['Student', 'Teacher', 'Drill Coordinator']);
    expect(host.querySelector('input[type=password]')).toBeNull();
    const input = host.querySelector('input');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'STU-001');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Continue to Google verification').click());
    await act(async () => button('Google verification').click());
    expect(apiRequest).toHaveBeenCalledWith('/auth/google-registration', '', {
      method: 'POST', body: JSON.stringify({ credential: 'verified-credential', id: 'STU-001', role: 'Student' }),
    });
    expect(host.textContent).toContain('Your campus administrator will review the request.');
    expect(signedIn).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.history.replaceState(null, '', '/');
  }
});

test('manual campus mode opens password sign-in even from an old registration link', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, '', '/#register');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<WebLoginPage campus={{ manualAccounts: true, google: false, registration: false }}
      navigate={jest.fn()} onLoginSuccess={jest.fn()} />));
    expect(host.querySelector('input[type=password]')).not.toBeNull();
    expect(host.textContent).toContain('issued by your administrator');
    expect(host.textContent).not.toMatch(/Google verification|Request campus access/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.history.replaceState(null, '', '/');
  }
});

test('System Admin enrollment displays recovery codes before opening the setup workspace', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const signedIn = jest.fn();
  const user = { role: 'System Admin' };
  apiRequest.mockReset();
  apiRequest.mockResolvedValueOnce({ mfaRequired: true, challenge: 'setup-challenge', setupKey: 'SETUPKEY' });
  apiRequest.mockResolvedValueOnce({ user, session: { token: 'verified-session' }, recoveryCodes: ['recovery-code'] });
  const click = text => act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === text).click());
  try {
    await act(async () => root.render(<WebLoginPage campus={{ google: true, registration: false }}
      navigate={jest.fn()} onLoginSuccess={signedIn} />));
    await click('Google verification');
    expect(host.textContent).toContain('Set up your authenticator');
    expect(signedIn).not.toHaveBeenCalled();
    await act(async () => {
      const code = host.querySelector('input[autocomplete="one-time-code"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(code, '123456');
      code.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Verify and sign in');
    expect(apiRequest).toHaveBeenLastCalledWith('/auth/platform-mfa', '', {
      method: 'POST', body: JSON.stringify({ challenge: 'setup-challenge', code: '123456' }),
    });
    expect(host.textContent).toContain('recovery-code');
    expect(host.querySelector('input')).toBeNull();
    expect(signedIn).not.toHaveBeenCalled();
    await click('Continue to setup');
    expect(signedIn).toHaveBeenCalledWith('verified-session', user);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
