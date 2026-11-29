import React, { useState } from 'react';
import { Check, ClipboardCheck, Download, Users } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { ANDROID_DOWNLOAD_URL } from '../config';

export function EmptyState({ icon: Icon = ClipboardCheck, title, children }) {
  return <div className="empty-state"><Icon size={30} strokeWidth={1.4} /><h3>{title}</h3><p>{children}</p></div>;
}

export function FloorClearances({ floors = [] }) {
  return <div className="clearance-grid">{floors.map(f => {
    const cleared = f.totalOccupants > 0 && f.remaining === 0;
    return <div key={f.floor} className="clearance-card"><div><strong>Floor {f.floor}</strong><span className={`pill ${cleared ? 'green' : f.totalOccupants ? 'amber' : ''}`}>{cleared ? 'Accounted for' : f.totalOccupants ? 'In progress' : 'No baseline'}</span></div><p><strong>{f.evacuated}</strong> / {f.totalOccupants} at assembly</p><progress max={Math.max(1, f.totalOccupants)} value={f.evacuated} /><small>{f.remaining} remaining</small></div>;
  })}</div>;
}

export default function OperationsPanel({ data, token, canManage, onRefresh, onMessage }) {
  const [clearing, setClearing] = useState(null);
  const clear = async ({ userId: id, name, peerReportPoint, peerReportPointId }) => {
    if (!window.confirm(peerReportPoint
      ? `Confirm that you verified ${name} (${id}) at ${peerReportPoint}?`
      : `Confirm that you verified ${name} (${id}) in person?`)) return;
    setClearing(id);
    try {
      const result = await apiRequest(`/checkin/clear/${encodeURIComponent(id)}`, token, {
        method: 'PUT', body: JSON.stringify({ drillId: data.activeDrill.id, ...(peerReportPointId && { peerReportPointId }) }),
      });
      onMessage(result.message);
      await onRefresh();
    }
    catch (err) { onMessage(err.message, true); } finally { setClearing(null); }
  };
  if (!canManage) return <section className="panel"><EmptyState title="Staff access required">Campus Admins and Drill Coordinators can view live occupancy.</EmptyState></section>;
  if (!data) return <section className="panel"><EmptyState title="Waiting for occupancy data">Live drill information will appear when the server responds.</EmptyState></section>;
  if (!data.activeDrill) return <section className="panel"><EmptyState title="Ready for the next drill">Start a drill to establish the participant baseline and monitor arrivals, floor clearances, and students who need assistance.</EmptyState></section>;
  return <div className="panel-stack">
    <section className="panel padded"><div className="section-heading"><div><span className="eyebrow">ACTIVE DRILL</span><h2>{data.activeDrill.name}</h2></div><span className="pill amber">In progress</span></div><FloorClearances floors={data.floorClearances} /></section>
    <section className="panel padded"><div className="section-heading"><div><h2>Room occupancy</h2><p>Headcounts by last recorded room during the active drill.</p></div><Users size={19} /></div><div className="table-wrap"><table><thead><tr><th>Room</th><th>Floor</th><th>Occupants</th><th>Wi-Fi records</th><th>Manual records</th></tr></thead><tbody>{(data.rooms || []).map(r => <tr key={r.roomId}><td><strong>{r.roomName}</strong><small>{r.roomId}</small></td><td>{r.floor}</td><td>{r.totalHeadcount}</td><td>{r.autoRSSI}{r.demoCount > 0 && <small>{r.demoCount} two-router demo</small>}</td><td>{r.manualOverride}</td></tr>)}</tbody></table>{!data.rooms?.length && <p className="table-empty">No room occupancy recorded yet.</p>}</div></section>
    <section className="panel padded">
      <div className="section-heading"><div><h2>People to account for</h2><p>Participants who have not completed assembly-area check-in.</p></div><span className="pill amber">{data.missingList?.length || 0}</span></div>
      <div className="table-wrap"><table><thead><tr><th>Participant</th><th>Last recorded room</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{(data.missingList || []).map(p => <tr key={p.userId}>
          <td><strong>{p.name}</strong><small>{p.userId}</small></td>
          <td>{p.originRoom}{p.roomDemo && <small>Two-router demo estimate</small>}{p.roomRecordedAt && <small>Recorded at {new Date(p.roomRecordedAt).toLocaleTimeString()}</small>}</td>
          <td>{p.faceVerified ? 'Photo matched · Awaiting marshal' : p.status || 'Awaiting check-in'}
            {p.peerReportPoint && <small>Reported at {p.peerReportPoint} · Awaiting marshal</small>}</td>
          <td><button className="button compact" disabled={clearing !== null} onClick={() => clear(p)}>
            <Check size={14} />{clearing === p.userId ? 'Saving…' : p.peerReportPoint ? 'Verify peer check-in' : 'Confirm in person'}
          </button></td>
        </tr>)}</tbody></table>{!data.missingList?.length && <p className="table-empty">No unaccounted participants reported.</p>}</div>
    </section>
    <section className="panel padded"><div className="section-heading"><div><h2>Locations to verify</h2><p>Participants without a confirmed classroom location.</p></div><span className="pill">{data.unverifiedList?.length || 0}</span></div><div className="table-wrap"><table><thead><tr><th>Participant</th><th>Email</th><th>Department</th></tr></thead><tbody>{(data.unverifiedList || []).map(p => <tr key={p.userId}><td><strong>{p.name}</strong><small>{p.userId}</small></td><td>{p.email}</td><td>{p.department || '—'}</td></tr>)}</tbody></table>{!data.unverifiedList?.length && <p className="table-empty">No unverified locations reported.</p>}</div></section>
    {ANDROID_DOWNLOAD_URL && <a className="download-link" href={ANDROID_DOWNLOAD_URL} download><Download size={15} />Download the mobile app for presence scanning and check-in</a>}
  </div>;
}
