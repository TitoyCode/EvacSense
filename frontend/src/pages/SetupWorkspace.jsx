import React, { useCallback, useEffect, useState } from 'react';
import { Building2, ClipboardList, LogOut, Map, Users, Wifi } from 'lucide-react';
import Brand from '../components/Brand';
import BuildingMap from '../components/BuildingMap';
import BuildingSetup from '../components/BuildingSetup';
import CampusAdmin from '../components/CampusAdmin';
import ManualPeoplePanel from '../components/ManualPeoplePanel';
import PlanSubmissions from '../components/PlanSubmissions';
import FloorWifiSetup from '../components/FloorWifiSetup';
import { apiRequest } from '../lib/api';
import { CAMPUS_PATH, HOSTED_BUILD } from '../config';

const campusSetup = Boolean(CAMPUS_PATH || new URLSearchParams(window.location.search).get('campus') === 'main');
const operationsLink = CAMPUS_PATH ? `${CAMPUS_PATH}/` : '/';
const emptyEnrollment = { id: '', name: '', email: '', role: 'Student', password: '' };

function Enrollment({ token, campus }) {
  const [form, setForm] = useState(emptyEnrollment);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const change = key => event => setForm(current => ({ ...current, [key]: event.target.value }));
  async function enroll(event) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await apiRequest('/setup/enrollments', token, { method: 'POST', body: JSON.stringify(form) });
      setMessage(`${result.user.email} enrolled as ${result.user.role}.`);
      setForm(emptyEnrollment);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <section className="panel padded">
    <h2>Enroll a campus account</h2>
    <p className="field-help">Approved domains include {campus?.domains?.join(', ') || 'the domains configured for this campus'}.</p>
    <form className="campus-form" onSubmit={enroll}>
      <div className="form-grid">
        <label>Campus ID<input required maxLength={64} value={form.id} onChange={change('id')} /></label>
        <label>Full name<input required maxLength={120} value={form.name} onChange={change('name')} /></label>
        <label>Institutional email<input required type="email" maxLength={150} value={form.email} onChange={change('email')} /></label>
        <label>Campus role<select value={form.role} onChange={change('role')}>{['Admin', 'Drill Coordinator', 'Teacher', 'Student'].map(role => <option key={role}>{role}</option>)}</select></label>
        {campus?.demoAuth && <label>Demo password<input type="password" autoComplete="new-password" minLength={12} value={form.password} onChange={change('password')} /></label>}
      </div>
      {error && <div role="alert" className="notice error">{error}</div>}
      {message && <div role="status" className="notice success">{message}</div>}
      <button className="button primary" disabled={busy}><Users size={16} />{busy ? 'Enrolling…' : 'Enroll account'}</button>
    </form>
  </section>;
}

function SetupCampus({ token, tab }) {
  const [campus, setCampus] = useState(null);
  const [directory, setDirectory] = useState(null);
  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [submission, setSubmission] = useState(null);
  const refreshMap = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [metadata, nodeData, edgeData] = await Promise.all([
        apiRequest('/campus'), apiRequest('/nav/nodes', token), apiRequest('/nav/edges', token),
      ]);
      setCampus(metadata); setNodes(nodeData.nodes); setEdges(edgeData.edges);
      setDirectory(nodeData.campusDirectory ?? nodeData.citDirectory ?? metadata.citDirectory);
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, [token]);
  useEffect(() => { refreshMap(); }, [refreshMap]);
  async function saved(name) {
    const plan = submission;
    setSubmission(null);
    await refreshMap();
    if (name.toLowerCase() === plan.building.toLowerCase()) {
      try { await apiRequest(`/plan-submissions/${encodeURIComponent(plan.id)}/mapped`, token, { method: 'PUT' }); }
      catch (failure) { setError(failure.message); }
    }
    setRevision(current => current + 1);
  }
  return <>
    <div className="page-heading"><div><span className="eyebrow">CAMPUS SETUP</span><h1>{campus?.name || 'Campus workspace'}</h1></div><a href={operationsLink} className="button compact">Campus portal</a></div>
    {error && !['wifi', 'map'].includes(tab) && <div className="notice error" role="alert">{error}</div>}
    {tab === 'map' && <BuildingMap token={token} rawNodes={nodes} edges={edges} loading={loading} error={error}
      onRefresh={refreshMap} canManage canBlock={false} campusDirectory={directory} canEditCheckpoints={campus?.manualAccounts} />}
    {tab === 'wifi' && <FloorWifiSetup token={token} nodes={nodes} directory={directory} loading={loading} error={error} />}
    {tab === 'plans' && <PlanSubmissions token={token} setupMode mappedBuildings={nodes.map(node => node.building)}
      onUsePlan={setSubmission} revision={revision} />}
    {tab === 'accounts' && campus && (campus.manualAccounts ? <ManualPeoplePanel token={token} canManageAdmins />
      : <Enrollment token={token} campus={campus} />)}
    {submission && <BuildingSetup token={token} initialBuilding={submission.building} initialPlan={submission}
      onClose={() => setSubmission(null)} onSaved={saved} />}
  </>;
}

export default function SetupWorkspace({ token, user, campus, onLogout }) {
  const [tab, setTab] = useState('plans');
  return <div className="app-shell">
    <aside className="app-sidebar">
      <Brand onClick={() => window.location.assign('/setup')} />
      <div className="workspace-label">SYSTEM ADMIN</div>
      <nav className="main-nav" aria-label="Setup navigation">
        <a className={!campusSetup ? 'active' : ''} href="/setup"><Building2 size={18} />All campuses</a>
        {campusSetup && [[ClipboardList, 'plans', 'Submitted plans'], [Map, 'map', 'Map configuration'], ...(HOSTED_BUILD ? [[Wifi, 'wifi', 'Floor Wi-Fi']] : []), [Users, 'accounts', 'People & access']].map(([Icon, id, label]) =>
          <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}><Icon size={18} />{label}</button>)}
      </nav>
      <div className="sidebar-bottom"><div className="sidebar-user"><div className="avatar">ES</div><div><strong>{user.name}</strong><span>System Admin</span></div>
        <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={onLogout}><LogOut size={16} /></button></div></div>
    </aside>
    <main className="app-main"><div className="main-content">
      {campusSetup ? <SetupCampus token={token} tab={tab} /> : <>
        <div className="page-heading"><div><span className="eyebrow">EVACSENSE SETUP TEAM</span><h1>Campus administration</h1></div></div>
        <CampusAdmin token={token} demoAuth={campus?.demoAuth} />
      </>}
    </div></main>
  </div>;
}
