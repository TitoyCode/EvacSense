import React, { useEffect, useState } from 'react';
import WebLoginPage from './pages/WebLoginPage';
import Dashboard from './pages/Dashboard';
import AccountRecoveryPage from './pages/AccountRecoveryPage';
import SetupWorkspace from './pages/SetupWorkspace';
import { apiRequest } from './lib/api';
import { CAMPUS_PATH } from './config';

const setupRoute = window.location.pathname.replace(/\/$/, '') === `${CAMPUS_PATH}/setup`;
const campusTokenKey = `evacsense_token${CAMPUS_PATH}`;
const setupTokenKey = 'evacsense_setup_session';
const sessionStore = setupRoute ? sessionStorage : localStorage;
const tokenKey = setupRoute ? setupTokenKey : campusTokenKey;

export default function App() {
  const [view, setView] = useState('login');
  const [session, setSession] = useState(null);
  const [campus, setCampus] = useState(null);
  const [initialLoading, setInitialLoading] = useState(true);

  useEffect(() => {
    apiRequest('/campus').then(setCampus).catch(error => setCampus({ unavailable: true, message: error.message }));
    const validateSession = async () => {
      const savedToken = sessionStore.getItem(tokenKey);
      if (!savedToken) {
        setInitialLoading(false);
        return;
      }

      try {
        const data = await apiRequest(setupRoute ? '/setup/session' : '/auth/validate-token', savedToken);
        if (data.status === 'success') {
          setSession({ token: savedToken, user: data.user });
        } else {
          sessionStore.removeItem(tokenKey);
        }
      } catch (err) {
        if (setupRoute || err.status === 401 || err.status === 403) sessionStore.removeItem(tokenKey);
      } finally {
        setInitialLoading(false);
      }
    };

    validateSession();
  }, []);

  const activeToken = session?.token;
  useEffect(() => {
    if (!activeToken || !campus?.manualAccounts || setupRoute) return undefined;
    let stopped = false;
    let checking = false;
    const validate = async () => {
      if (document.hidden || checking) return;
      checking = true;
      try { await apiRequest('/auth/validate-token', activeToken); }
      catch (error) {
        if (!stopped && (error.status === 401 || error.status === 403) && sessionStore.getItem(tokenKey) === activeToken) {
          sessionStore.removeItem(tokenKey);
          setSession(null);
          setView('login');
        }
      } finally { checking = false; }
    };
    const timer = window.setInterval(validate, 15000);
    document.addEventListener('visibilitychange', validate);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', validate);
    };
  }, [activeToken, campus?.manualAccounts]);

  const handleLoginSuccess = (token, user) => {
    const systemAdmin = user.role === 'System Admin';
    if (systemAdmin) sessionStorage.setItem(setupTokenKey, token);
    else localStorage.setItem(campusTokenKey, token);

    if (systemAdmin !== setupRoute) {
      window.location.replace(systemAdmin ? '/setup' : `${CAMPUS_PATH}/`);
      return;
    }

    setSession({ token, user });
  };

  const handleLogout = () => {
    sessionStore.removeItem(tokenKey);
    setSession(null);
    setView('login');
  };

  if (initialLoading) {
    return (
      <div className="session-loading" role="status">
        <div className="session-spinner" />
        <p>Restoring your workspace…</p>
      </div>
    );
  }

  if (session) {
    const Workspace = setupRoute ? SetupWorkspace : Dashboard;
    return <Workspace {...session} campus={campus} onLogout={handleLogout} onSessionChange={handleLoginSuccess} />;
  }
  if (view === 'recovery') return <AccountRecoveryPage navigate={setView} />;
  return <WebLoginPage campus={campus} onLoginSuccess={handleLoginSuccess} navigate={setView} />;
}
