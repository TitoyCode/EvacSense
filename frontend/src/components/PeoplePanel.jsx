import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { apiRequest } from '../lib/api';

export default function PeoplePanel({ token }) {
  const [users, setUsers] = useState([]), [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [message, setMessage] = useState('');
  const [rejection, setRejection] = useState(null), [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    const results = await Promise.allSettled([apiRequest('/users', token), apiRequest('/admin/requests', token)]);
    if (results[0].status === 'fulfilled') setUsers(results[0].value.users || []);
    if (results[1].status === 'fulfilled') setRequests(results[1].value.requests || []);
      const failure = results.find(r => r.status === 'rejected'); if (failure) setError(failure.reason.message);
    setLoading(false);
  }, [token]);
  useEffect(() => { load(); }, [load]);
  const act = async (path, body) => {
    setBusy(true); setError(''); setMessage('');
    try { const result = await apiRequest(path, token, { method: 'PUT', ...(body ? { body: JSON.stringify(body) } : {}) }); setMessage(result.message || 'Updated.'); setRejection(null); setReason(''); await load(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const filtered = users.filter(u => `${u.name} ${u.email} ${u.id}`.toLowerCase().includes(search.toLowerCase()));
  return <div className="panel-stack">
    {error && <div className="notice error" role="alert">{error}</div>}{message && <div className="notice success" role="status">{message}</div>}
    <section className="panel padded"><div className="section-heading"><div><h2>Registration requests</h2><p>Review pending student and staff access.</p></div><button className="button compact" onClick={load} disabled={loading || busy}><RefreshCw size={14} />Refresh</button></div><div className="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Requested role</th><th>Review</th></tr></thead><tbody>{requests.map(r => <tr key={r.id}><td><strong>{r.name}</strong><small>{r.id}</small></td><td>{r.email}</td><td>{r.role}</td><td><div className="row-actions"><button className="button compact" disabled={busy} onClick={() => act(`/admin/requests/${encodeURIComponent(r.id)}/approve`)}>Approve</button><button className="text-button danger-text" disabled={busy} onClick={() => setRejection(r)}>Reject</button></div></td></tr>)}</tbody></table>{!requests.length && <p className="table-empty">{loading ? 'Loading requests…' : 'No pending requests.'}</p>}</div></section>
    <section className="panel padded"><div className="section-heading"><div><h2>People & access</h2><p>Manage registered accounts and roles.</p></div><input className="directory-search" aria-label="Search people" placeholder="Search name or email…" value={search} onChange={e => setSearch(e.target.value)} /></div><div className="table-wrap"><table><thead><tr><th>Account</th><th>Email</th><th>Role</th><th>Account access</th></tr></thead><tbody>{filtered.map(u => <tr key={u.id}><td><strong>{u.name}</strong><small>{u.id}</small></td><td>{u.email}</td><td><select aria-label={`Role for ${u.name}`} value={u.role} disabled={busy || u.role === 'Admin' || u.status !== 'active'} onChange={e => act(`/users/${encodeURIComponent(u.id)}/role`, { role: e.target.value })}>{(u.role === 'Admin' ? ['Admin'] : ['Student', 'Teacher', 'Drill Coordinator']).map(r => <option key={r}>{r}</option>)}</select></td><td>{u.status === 'locked' ? <button className="button compact" disabled={busy} onClick={() => act(`/admin/users/${encodeURIComponent(u.id)}/unlock`)}>Unlock account</button> : <span className="pill">{u.status || 'Unknown'}</span>}</td></tr>)}</tbody></table>{!filtered.length && <p className="table-empty">{loading ? 'Loading accounts…' : 'No accounts found.'}</p>}</div></section>
    {rejection && <div className="modal-backdrop"><section className="modal small-modal" role="dialog" aria-modal="true" aria-labelledby="reject-title"><header><h2 id="reject-title">Reject request</h2><button className="icon-button" onClick={() => setRejection(null)} aria-label="Close"><X size={18} /></button></header><p className="muted">Provide a reason for {rejection.name}.</p><form onSubmit={e => { e.preventDefault(); act(`/admin/requests/${encodeURIComponent(rejection.id)}/reject`, { reason }); }}><label>Reason<textarea autoFocus required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label><footer><button type="button" className="button" onClick={() => setRejection(null)}>Cancel</button><button className="button danger" disabled={busy || !reason.trim()}>Reject request</button></footer></form></section></div>}
  </div>;
}
