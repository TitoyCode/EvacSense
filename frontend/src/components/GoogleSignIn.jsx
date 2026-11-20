import React, { useEffect, useRef, useState } from 'react';

let scriptPromise;
function loadGoogle() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => resolve(window.google.accounts.id);
      script.onerror = () => { script.remove(); scriptPromise = null; reject(new Error('Google sign-in could not load.')); };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export default function GoogleSignIn({ challenge, onCredential }) {
  const target = useRef(null);
  const callback = useRef(onCredential);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  callback.current = onCredential;

  useEffect(() => {
    let live = true;
    Promise.all([loadGoogle(), challenge()]).then(([identity, config]) => {
      if (!live) return;
      identity.initialize({
        client_id: config.clientId,
        nonce: config.nonce,
        auto_select: false,
        callback: async response => {
          if (!live) return;
          setBusy(true);
          setError('');
          try { await callback.current(response.credential); }
          catch (failure) { if (live) { setError(failure.message); setRetry(value => value + 1); } }
          finally { if (live) setBusy(false); }
        },
      });
      target.current.replaceChildren();
      identity.renderButton(target.current, { theme: 'outline', text: 'signin_with', size: 'large', shape: 'rectangular' });
    }).catch(failure => { if (live) setError(failure.message); });
    return () => { live = false; };
  }, [challenge, retry]);

  return <div className="google-auth">
    <div ref={target} />
    {busy && <p role="status">Verifying your Google account…</p>}
    {error && <div className="notice error" role="alert"><span>{error}</span><button type="button" onClick={() => { setError(''); setRetry(value => value + 1); }}>Retry</button></div>}
  </div>;
}
