import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, ArrowDownToLine, Building2, CircleHelp, ClipboardList, FileText, LayoutDashboard, LogOut, Map, MapPin, Play, ShieldCheck, Square, TriangleAlert, Users, Wifi, X } from 'lucide-react';
import { ANDROID_DOWNLOAD_URL, API_BASE_URL, HOSTED_BUILD } from '../config';
import { apiRequest } from '../lib/api';
import BuildingMap from '../components/BuildingMap';
import OperationsPanel from '../components/OperationsPanel';
import ReportsPanel from '../components/ReportsPanel';
import PeoplePanel from '../components/PeoplePanel';
import ManualPeoplePanel from '../components/ManualPeoplePanel';
import Brand from '../components/Brand';
import PlanSubmissions from '../components/PlanSubmissions';
import AccountPasswordPanel from '../components/AccountPasswordPanel';
import TeacherCheckpointPanel from '../components/TeacherCheckpointPanel';
import AssemblyPointEditor from '../components/AssemblyPointEditor';
import SectionPanel from '../components/SectionPanel';
import PeerCheckInPanel from '../components/PeerCheckInPanel';
import FloorWifiSetup from '../components/FloorWifiSetup';

const TABS = {
  map: { label: 'Building map', title: 'Building evacuation map', description: 'Explore rooms, check pathways, and find your assembly area.' },
  wifi: { label: 'Floor Wi-Fi', title: 'Campus Wi-Fi', description: 'Assign routers to building floors and check-in locations.' },
  operations: { label: 'Live occupancy', title: 'Evacuation overview', description: 'Monitor classroom baselines, assembly arrivals, and floor clearances.' },
  reports: { label: 'Drill reports', title: 'Drill reports', description: 'Review attendance records and the progress of previous drills.' },
  people: { label: 'People & access', title: 'People & access', description: 'Review registration requests and manage institutional access.' },
  plans: { label: 'Floor plan submissions', title: 'Floor plan submissions', description: 'Send building plans to the EvacSense setup team.' },
  checkpoint: { label: 'Class & checkpoint', title: 'Class and checkpoint', description: 'Manage your class list and confirm students during drills.' },
  account: { label: 'Account', title: 'Your account', description: 'Manage the password for your campus account.' },
  sections: { label: 'Sections', title: 'Class sections', description: 'Manage rosters and review attendance by section.' },
  peers: { label: 'Classmates', title: 'Classmate safety', description: 'See check-in updates for students in your sections.' },
};

export default function Dashboard({ user, token, campus, onLogout, onSessionChange }) {
  const [tab, setTab] = useState(() => user.role === 'Student' && campus?.campusRegistration ? 'peers' : 'map');
  const [nodes, setNodes] = useState([]), [edges, setEdges] = useState([]);
  const [directory, setDirectory] = useState(null);
  const [mapLoading, setMapLoading] = useState(true), [mapError, setMapError] = useState('');
  const [data, setData] = useState(null), [dataError, setDataError] = useState('');
  const [streamStatus, setStreamStatus] = useState('connecting');
  const [message, setMessage] = useState(null);
  const [drillModal, setDrillModal] = useState(false), [drillName, setDrillName] = useState('');
  const [busy, setBusy] = useState(false);
  const [assemblyEditor, setAssemblyEditor] = useState(false);
  const graphRequest = useRef(0);
  const occupancyRequest = useRef(0);
  const canManage = ['Admin', 'Drill Coordinator'].includes(user.role);
  const isAdmin = user.role === 'Admin';
  const canEditCheckpoints = isAdmin && campus?.manualAccounts;
  const canSetUpWifi = isAdmin && HOSTED_BUILD;
  const tabs = [[Map, 'map'], ...(canSetUpWifi ? [[Wifi, 'wifi']] : []), [Activity, 'operations'], ...(canManage ? [[FileText, 'reports']] : []),
    ...(isAdmin ? [[Users, 'people'], [ClipboardList, 'plans']] : []),
    ...(campus?.manualAccounts && user.role === 'Teacher' ? [[Users, 'checkpoint'], [ClipboardList, 'sections']] : []),
    ...(campus?.campusRegistration && user.role === 'Student' ? [[Users, 'peers']] : []),
    ...(campus?.manualAccounts ? [[ShieldCheck, 'account']] : [])];
  const institution = campus?.name || 'EvacSense';
  const activeDrill = data?.activeDrill;
  const notify = (text, error = false) => setMessage({ text, error });
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);
  const refreshGraph = useCallback(async quiet => {
    const id = ++graphRequest.current;
    if (quiet !== true) setMapLoading(true);
    try {
      const [nodeData, edgeData] = await Promise.all([apiRequest('/nav/nodes', token), apiRequest('/nav/edges', token)]);
      if (id === graphRequest.current) {
        setNodes(current => JSON.stringify(current) === JSON.stringify(nodeData.nodes || []) ? current : nodeData.nodes || []);
        setEdges(current => JSON.stringify(current) === JSON.stringify(edgeData.edges || []) ? current : edgeData.edges || []);
        setDirectory(nodeData.campusDirectory ?? nodeData.citDirectory ?? campus?.citDirectory);
        setMapError('');
      }
    } catch (err) { if (id === graphRequest.current) setMapError(err.message); }
    finally { if (id === graphRequest.current) setMapLoading(false); }
  }, [token, campus?.citDirectory]);
  const refreshOperations = useCallback(async () => {
    if (!canManage) return;
    const id = ++occupancyRequest.current;
    try {
      const result = await apiRequest('/presence/occupancy', token);
      if (id === occupancyRequest.current) { setData(result); setDataError(''); }
    } catch (err) { if (id === occupancyRequest.current) setDataError(err.message); }
  }, [token, canManage]);
  useEffect(() => {
    refreshGraph(); refreshOperations();
    if (campus?.liveEvents === false) {
      setStreamStatus('polling');
      const presencePoll = setInterval(refreshOperations, 8000);
      const mapPoll = setInterval(() => refreshGraph(true), 15000);
      return () => { clearInterval(presencePoll); clearInterval(mapPoll); };
    }
    const connection = new AbortController();
    let streamLive = false;
    let retry;
    async function listen() {
      try {
        const response = await fetch(`${API_BASE_URL}/api/presence/realtime`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
          signal: connection.signal,
        });
        if (!response.ok || !response.body) throw new Error('Updates unavailable');
        streamLive = true; setStreamStatus('live');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let pending = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const frames = pending.split(/\r?\n\r?\n/);
          pending = frames.pop();
          for (const frame of frames) {
            const data = frame.split(/\r?\n/).find(line => line.startsWith('data:'));
            if (!data) continue;
            try {
              const event = JSON.parse(data.slice(5));
              if (event.type === 'route_recompute') refreshGraph(true);
              if (event.type === 'occupancy_changed') refreshOperations();
            } catch { /* Full refreshes recover incomplete update events. */ }
          }
        }
      } catch { /* Polling continues during API interruptions. */ }
      if (connection.signal.aborted) return;
      streamLive = false;
      setStreamStatus('reconnecting');
      retry = setTimeout(listen, 3000);
    }
    listen();
    const fallback = setInterval(() => { refreshOperations(); if (!streamLive) refreshGraph(true); }, 15000);
    return () => { connection.abort(); clearTimeout(retry); clearInterval(fallback); };
  }, [campus?.liveEvents, refreshGraph, refreshOperations, token]);
  const handleDrill = async e => {
    e.preventDefault(); setBusy(true); setMessage(null);
    try {
      const result = await apiRequest(activeDrill ? '/drill/conclude' : '/drill/start', token, { method: 'POST', ...(!activeDrill ? { body: JSON.stringify({ name: drillName.trim() }) } : {}) });
      notify(result.message); setDrillModal(false); setDrillName(''); await refreshOperations();
    } catch (err) { notify(err.message, true); } finally { setBusy(false); }
  };
  const logout = async () => { try { await apiRequest('/auth/logout', token, { method: 'POST' }); } catch { /* Local logout remains available while offline. */ } onLogout(); };
  const stats = [
    { label: 'At assembly area', value: data ? data.arrivedCount || 0 : '—', detail: data?.activeDrill ? `of ${data.totalParticipants || 0} recorded participants` : 'Awaiting an active drill', icon: ShieldCheck, color: 'green' },
    { label: 'Unaccounted for', value: data ? data.missingList?.length || 0 : '—', detail: 'Awaiting assembly check-in', icon: Users, color: 'neutral' },
    { label: 'Distress alerts', value: data ? data.distressCount || 0 : '—', detail: data?.distressCount ? 'Attention required' : 'Reported during the drill', icon: TriangleAlert, color: data?.distressCount ? 'red' : 'neutral' },
    { label: 'Blocked pathways', value: mapLoading || mapError ? '—' : edges.filter(e => e.isBlocked).length, detail: 'Across mapped buildings', icon: ClipboardList, color: edges.some(e => e.isBlocked) ? 'amber' : 'neutral' },
  ];
  return <div className="app-shell">
    <aside className="app-sidebar"><Brand onClick={() => setTab('map')} />
      <div className="workspace-label">OPERATIONS</div><nav className="main-nav" aria-label="Main navigation">{tabs.map(([Icon, id]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}><Icon size={18} /><span>{TABS[id].label}</span>{tab === id && <span className="nav-active-dot" />}</button>)}</nav>
      <div className="sidebar-bottom"><div className="sidebar-station"><span className="eyebrow">OPERATING SITE</span><strong><Building2 size={16} />{institution}</strong><span>Campus safety operations</span></div>{ANDROID_DOWNLOAD_URL && <a className="sidebar-download" href={ANDROID_DOWNLOAD_URL} download><ArrowDownToLine size={17} /><span>Get the mobile app</span></a>}<div className="sidebar-user"><div className="avatar">{(user.name || 'U').split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase()}</div><div><strong>{user.name}</strong><span>{user.role}</span></div><button className="icon-button" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={17} /></button></div></div>
    </aside>
    <div className="app-main"><header className="topbar"><div className="breadcrumb"><LayoutDashboard size={15} /><span>Operations</span><span>/</span><strong>{TABS[tab].label}</strong></div><div className="topbar-right"><span className={`connection-indicator ${streamStatus === 'live' ? 'connected' : ''}`}><span className="status-dot" />{streamStatus === 'live' ? 'Live connection' : streamStatus === 'polling' ? 'Automatic refresh' : streamStatus === 'connecting' ? 'Connecting…' : 'Reconnecting…'}</span><span className="topbar-divider" /><span className="institution">{institution}</span></div></header>
      <main className="main-content" id="building-map"><div className="page-heading"><div><div className="page-eyebrow"><span className="eyebrow">CAMPUS EVACUATION / CONTROL</span><span className="pill">{activeDrill ? 'Drill in progress' : data ? 'Standby' : 'Waiting for data'}</span></div><h1>{TABS[tab].title}</h1><p>{TABS[tab].description}</p></div>{canManage && <button className={`button ${activeDrill ? 'danger-outline' : 'primary'}`} disabled={!data || busy} onClick={() => setDrillModal(true)}>{activeDrill ? <Square size={14} /> : <Play size={14} />}{activeDrill ? 'Conclude drill' : 'Start a drill'}</button>}</div>
        {message && <div className={`notice ${message.error ? 'error' : 'success'}`} role={message.error ? 'alert' : 'status'}><span>{message.text}</span><button className="icon-button" aria-label="Dismiss message" onClick={() => setMessage(null)}><X size={15} /></button></div>}
        {dataError && <div className="notice warning" role="alert"><span>{dataError} Occupancy figures may be out of date.</span><button onClick={refreshOperations}>Retry</button></div>}
        <div className="stats-grid">{stats.map(s => <div className={`stat-card ${s.color}`} key={s.label}><div><span>{s.label}</span><s.icon size={17} /></div><strong>{s.value}</strong><p>{s.detail}</p></div>)}</div>
        {!!data?.distressList?.length && <section className="distress-banner" role="alert"><TriangleAlert size={22} /><div><strong>{data.distressList.length} distress {data.distressList.length === 1 ? 'alert requires' : 'alerts require'} attention</strong><p>{data.distressList.map(p => `${p.name || p.userId}: ${p.location || p.distressLocation || 'Location unconfirmed'}`).join(' · ')}</p></div><button className="button compact" onClick={() => setTab('operations')}>View occupancy</button></section>}
        {tab === 'map' && <>
          <div className="workspace-heading"><div><Map size={18} /><h2>{directory ? 'Campus map' : 'Spatial overview'}</h2></div>
            {canEditCheckpoints && !directory && <button className="button compact" disabled={mapLoading || Boolean(mapError)}
              onClick={() => setAssemblyEditor(true)}><MapPin size={15} />Assembly points</button>}
          </div>
          <BuildingMap token={token} rawNodes={nodes} edges={edges} loading={mapLoading} error={mapError} onRefresh={refreshGraph}
            canManage={false} canBlock={canManage} campusDirectory={directory} occupancy={data?.rooms}
            canEditCheckpoints={canEditCheckpoints} />
          <div className="map-guidance"><CircleHelp size={16} /><p>Verify routes and doorways against the approved campus evacuation plan.</p></div>
        </>}
        {tab === 'operations' && <OperationsPanel token={token} data={data} canManage={canManage} onRefresh={refreshOperations} onMessage={notify} />}
        {tab === 'wifi' && canSetUpWifi && <FloorWifiSetup token={token} nodes={nodes} directory={directory} loading={mapLoading} error={mapError} />}
        {tab === 'reports' && canManage && <ReportsPanel token={token} />}
        {tab === 'people' && isAdmin && (campus?.manualAccounts ? <ManualPeoplePanel token={token} /> : <PeoplePanel token={token} />)}
        {tab === 'plans' && isAdmin && <PlanSubmissions token={token} />}
        {tab === 'checkpoint' && <TeacherCheckpointPanel token={token} />}
        {tab === 'sections' && <SectionPanel token={token} />}
        {tab === 'peers' && <PeerCheckInPanel token={token} />}
        {tab === 'account' && <AccountPasswordPanel token={token} onChanged={onSessionChange} />}
        <footer className="app-footer"><span>EvacSense<span> / </span>Campus evacuation management</span><span><ShieldCheck size={13} />Campus safety operations</span></footer>
      </main>
    </div>
    {assemblyEditor && !directory && <AssemblyPointEditor token={token} nodes={nodes} onClose={() => setAssemblyEditor(false)} onSaved={refreshGraph} />}
    {drillModal && <div className="modal-backdrop"><section className="modal small-modal" role="dialog" aria-modal="true" aria-labelledby="drill-title"><header><h2 id="drill-title">{activeDrill ? 'Conclude active drill' : 'Start an evacuation drill'}</h2><button className="icon-button" aria-label="Close" disabled={busy} onClick={() => setDrillModal(false)}><X size={18} /></button></header><p className="muted">{activeDrill ? `Conclude “${activeDrill.name}” and preserve its attendance records for review.` : 'Starting a drill establishes participant baselines and enables live evacuation monitoring.'}</p>{message?.error && <div className="notice error" role="alert">{message.text}</div>}<form onSubmit={handleDrill}>{!activeDrill && <label>Drill name<input autoFocus required maxLength={120} value={drillName} onChange={e => setDrillName(e.target.value)} placeholder="e.g. November campus evacuation drill" /></label>}<footer><button type="button" className="button" disabled={busy} onClick={() => setDrillModal(false)}>Cancel</button><button className={`button ${activeDrill ? 'danger' : 'primary'}`} disabled={busy || (!activeDrill && !drillName.trim())}>{busy ? 'Saving…' : activeDrill ? 'Conclude drill' : 'Start drill'}</button></footer></form></section></div>}
  </div>;
}
