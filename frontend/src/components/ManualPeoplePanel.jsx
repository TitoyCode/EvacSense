import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import IssuedCampusPassword from './IssuedCampusPassword';

const staffRoles = ['Student', 'Teacher', 'Drill Coordinator'];
const emptyPerson = { id: '', name: '', email: '', role: 'Student' };
const accessActions = [ ['approve', 'Approve'], ['reject', 'Reject'], ['activate', 'Activate'], ['deactivate', 'Deactivate'] ];

export default function ManualPeoplePanel({ token, canManageAdmins = false }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(emptyPerson);
  const [decision, setDecision] = useState(null);
  const [issued, setIssued] = useState(null);
  const rosterRead = useRef({ version: 0, inFlight: false });
  const saving = useRef(false);
  const roles = canManageAdmins ? [...staffRoles, 'Admin'] : staffRoles;

  const load = useCallback(async (foreground = false) => {
    const read = rosterRead.current;
    if (saving.current || read.inFlight) return;
    const version = ++read.version;
    read.inFlight = true;
    if (foreground) { setLoading(true); setError(''); }
    try {
      const { users } = await apiRequest('/users', token);
      if (version === read.version) setUsers(users);
    } catch (failure) {
      if (foreground && version === read.version) setError(failure.message);
    } finally {
      if (version === read.version) {
        read.inFlight = false;
        setLoading(false);
      }
    }
  }, [token]);
  useEffect(() => {
    const read = rosterRead.current;
    load(true);
    const sync = () => { if (!document.hidden) load(); };
    const timer = window.setInterval(sync, 10000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      read.version++;
      read.inFlight = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [load]);

  const change = field => event => setForm(current => ({ ...current, [field]: event.target.value }));
  async function save(path, method, data) {
    if (saving.current) return;
    saving.current = true;
    rosterRead.current.version++;
    rosterRead.current.inFlight = false;
    setLoading(false);
    setBusy(true);
    setError('');
    setMessage('');
    setIssued(null);
    try {
      const result = await apiRequest(path, token, { method, ...(data && { body: JSON.stringify(data) }) });
      if (result.removedId) setUsers(current => current.filter(user => user.id !== result.removedId));
      else if (result.user) setUsers(current => [
        ...current.filter(user => user.id !== result.user.id), result.user,
      ].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)));
      if (result.password) setIssued({ email: result.user.email, password: result.password });
      if (result.message) setMessage(result.message);
      if (method === 'POST') { setAdding(false); setForm(emptyPerson); }
      setDecision(null);
    } catch (failure) { setError(failure.message); }
    finally { saving.current = false; setBusy(false); }
  }

  const filtered = users.filter(user => `${user.name} ${user.email} ${user.id}`.toLowerCase().includes(search.trim().toLowerCase()));
  const personPath = user => `/users/${encodeURIComponent(user.id)}`;
  const passwordAction = user => user.passwordReady ? 'Replace password' : 'Issue password';
  return <div className="panel-stack">
    {error && !decision && <div className="notice error" role="alert">{error}</div>}
    {message && <div className="notice success" role="status">{message}</div>}
    {issued && <IssuedCampusPassword {...issued} onDismiss={() => setIssued(null)} />}
    {adding && <section className="panel padded"><h2>{adding === 'authorize' ? 'Authorize an institutional ID' : 'Add person'}</h2>
      {adding === 'authorize' && <p className="field-help">Check the ID, email and role against the institution’s records before authorizing registration.</p>}
      <form className="campus-form" onSubmit={event => { event.preventDefault(); save(adding === 'authorize' ? '/users/authorize-id' : '/users', 'POST', { ...form, id: adding === 'authorize' ? form.id : form.id.trim() }); }}>
        <div className="form-grid">
          <label>Campus ID<input autoFocus required maxLength={adding === 'authorize' ? 11 : 64}
            pattern={adding === 'authorize' ? '[0-9]{2}-[0-9]{4}-[0-9]{3}' : '[a-zA-Z0-9_\\-]+'} placeholder={adding === 'authorize' ? '12-3456-789' : undefined}
            value={form.id} onChange={change('id')} /></label>
          {adding !== 'authorize' && <label>Full name<input required maxLength={120} value={form.name} onChange={change('name')} /></label>}
          <label>Institutional email<input required type="email" maxLength={150} value={form.email} onChange={change('email')} /></label>
          <label>Role<select value={form.role} onChange={change('role')}>{(adding === 'authorize' ? roles.slice(0, 2) : roles).map(role => <option key={role}>{role}</option>)}</select></label>
        </div>
        <div className="row-actions"><button className="button primary" disabled={busy}>{adding === 'authorize' ? 'Authorize ID' : 'Add person'}</button>
          <button type="button" className="button" disabled={busy} onClick={() => { setAdding(false); setForm(emptyPerson); }}>Cancel</button></div>
      </form>
    </section>}
    <section className="panel padded">
      <div className="section-heading"><h2>People & access</h2><div className="row-actions">
        <button className="button compact" onClick={() => load(true)} disabled={busy || loading}><RefreshCw size={14} />Refresh</button>
        <button className="button compact" onClick={() => setAdding('authorize')} disabled={busy || adding}>Authorize ID</button>
        <button className="button primary compact" onClick={() => setAdding(true)} disabled={busy || adding}><Plus size={15} />Add person</button>
      </div></div>
      <input className="directory-search" aria-label="Search people" placeholder="Search name, email or campus ID" value={search} onChange={event => setSearch(event.target.value)} />
      <div className="table-wrap"><table><thead><tr><th>Account</th><th>Email</th><th>Role</th><th>Access</th><th>Actions</th></tr></thead>
        <tbody>{filtered.map(user => {
          const editable = canManageAdmins || user.role !== 'Admin';
          const active = user.status === 'active';
          const pending = user.status === 'Pending Approval';
          const canPerform = { approve: pending && user.passwordReady && user.registrationVerified,
            reject: pending && user.registrationVerified, activate: user.status === 'locked' && user.passwordReady, deactivate: active && user.passwordReady };
          const status = pending && !user.passwordReady ? 'Authorized · Awaiting registration' : user.status === 'locked' ? 'Deactivated'
            : active ? user.passwordReady ? 'Active' : 'Needs password' : user.status;
          return <tr key={user.id}>
            <td><strong>{user.name}</strong><small>{user.id}</small></td><td>{user.email}</td>
            <td>{editable && active ? <select value={user.role} aria-label={`Role for ${user.name}`} disabled={busy}
              onChange={event => save(`${personPath(user)}/role`, 'PUT', { role: event.target.value })}>
              {roles.map(role => <option key={role}>{role}</option>)}
            </select> : user.role}</td>
            <td><span className="pill">{status}</span></td>
            <td>{editable && <div className="row-actions">
              {active && <button className="button compact" disabled={busy} onClick={() => setDecision({ user, remove: false })}>{passwordAction(user)}</button>}
              {accessActions.filter(([action]) => canPerform[action]).map(([action, label]) => <button key={action} className="button compact" disabled={busy}
                onClick={() => save(`${personPath(user)}/access`, 'PUT', { action })}>{label}</button>)}
              <button className="text-button danger-text" disabled={busy} onClick={() => setDecision({ user, remove: true })}>Remove person</button>
            </div>}</td>
          </tr>;
        })}</tbody></table>
        {!filtered.length && <p className="table-empty">{loading ? 'Loading accounts…' : 'No accounts found.'}</p>}
      </div>
    </section>
    {decision && <div className="modal-backdrop"><section className="modal small-modal" role="dialog" aria-modal="true" aria-labelledby="account-action">
      <header><h2 id="account-action">{decision.remove ? 'Remove person from campus' : passwordAction(decision.user)}</h2></header>
      <p>{decision.user.name} · {decision.user.email}</p>
      <p>{decision.remove ? 'This removes the person from the roster and ends their sessions. Drill records are kept.' : 'A new password will end any existing campus session for this account.'}</p>
      {error && <div className="notice error" role="alert">{error}</div>}
      <footer><button autoFocus className="button" disabled={busy} onClick={() => { setDecision(null); setError(''); }}>Cancel</button>
        <button className={`button ${decision.remove ? 'danger' : 'primary'}`} disabled={busy} onClick={() => decision.remove
          ? save(personPath(decision.user), 'DELETE') : save(`${personPath(decision.user)}/password`, 'PUT')}>
          {decision.remove ? 'Remove person' : passwordAction(decision.user)}
        </button></footer>
    </section></div>}
  </div>;
}
