import React, { useEffect, useState } from 'react';
import { platformRequest } from '../lib/api';
import { API_ORIGIN, HOSTED_BUILD } from '../config';
import IssuedCampusPassword from './IssuedCampusPassword';

const initial = { name: '', id: '', domains: '', adminName: '', email: '', password: '' };
const fields = [
  ['name', 'University name', 'text', 'North Valley University'],
  ['id', 'Workspace address', 'text', 'north-valley'],
  ['domains', 'Institutional email domains', 'text', 'nvu.edu, students.nvu.edu'],
  ['adminName', 'Campus administrator name', 'text', ''],
  ['email', 'Campus administrator email', 'email', 'admin@nvu.edu'],
  ['password', 'Local demo password', 'password', ''],
];

const setupLink = campus => campus.id === 'main' ? '/setup?campus=main' : `${campus.url}setup`;
const androidOrigin = HOSTED_BUILD ? window.location.origin : API_ORIGIN;

export default function CampusAdmin({ token, demoAuth }) {
  const [campuses, setCampuses] = useState([]);
  const [form, setForm] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);
  const [issued, setIssued] = useState(null);

  useEffect(() => {
    let mounted = true;
    platformRequest(token).then(result => { if (mounted) setCampuses(result.campuses); })
      .catch(err => { if (mounted) setError(err.message); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [token]);

  async function provision(event) {
    event.preventDefault();
    setBusy(true);
    setCreated(null);
    setIssued(null);
    setError('');
    try {
      const result = await platformRequest(token, {
        method: 'POST', body: JSON.stringify(form), timeoutMs: 60000,
      });
      setCampuses(current => [...current, result.campus]);
      setCreated(result.campus);
      if (result.password) setIssued({ email: result.email, password: result.password });
      setForm(initial);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <div className="panel-stack">
    <section className="panel padded">
      <h2>Campus workspaces</h2>
      {loading ? <p role="status">Loading universities…</p> : campuses.length ? <div className="table-wrap">
        <table><thead><tr><th>Campus</th><th>Email domains</th><th>Pending plans</th><th>{androidOrigin ? 'Android server address' : 'Android API port'}</th><th>Workspace</th></tr></thead>
          <tbody>{campuses.map(campus => <tr key={campus.id}>
            <td><strong>{campus.name}</strong></td><td>{campus.domains.join(', ')}</td><td>{campus.pendingPlans ?? '—'}</td><td>{androidOrigin ? <code>{androidOrigin}{campus.url}</code> : campus.port}</td>
            <td>{campus.running ? <div className="row-actions"><a className="button compact" href={setupLink(campus)}>Manage setup</a>
              <a className="button compact" href={campus.url}>Campus sign-in</a></div> : 'Offline'}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p>No additional universities have been created.</p>}
    </section>
    <section className="panel padded">
      <h2>Enroll a campus</h2>
      <p className="field-help">Enter approved institutional email domains and enroll the first campus Admin. Include any separate student domain.</p>
      <form className="campus-form" onSubmit={provision}>
        <div className="form-grid">
          {fields.filter(([key]) => demoAuth || key !== 'password').map(([key, label, type, placeholder]) => <label key={key}>{label}
            <input required type={type} placeholder={placeholder} value={form[key]} disabled={busy}
              autoComplete={key === 'password' ? 'new-password' : 'off'} minLength={key === 'password' ? 12 : undefined}
              maxLength={key === 'id' ? 40 : undefined} pattern={key === 'id' ? '[a-z0-9]+(?:\\-[a-z0-9]+)*' : undefined}
              onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))} />
          </label>)}
        </div>
        {error && <div className="notice error" role="alert">{error}</div>}
        {created && <div className="notice success" role="status">
          <span>{created.name} is ready. The campus Admin can now submit plans.</span>
          <a className="button compact" href={setupLink(created)}>Manage setup</a>
        </div>}
        <button className="button primary" disabled={busy || loading}>{busy ? 'Creating workspace…' : 'Enroll campus'}</button>
      </form>
    </section>
    {issued && <IssuedCampusPassword {...issued} onDismiss={() => setIssued(null)} />}
  </div>;
}
