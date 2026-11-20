import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Printer, RefreshCw } from 'lucide-react';
import { API_BASE_URL } from '../config';
import { apiRequest } from '../lib/api';
import { EmptyState, FloorClearances } from './OperationsPanel';

export default function ReportsPanel({ token }) {
  const [drills, setDrills] = useState([]), [selected, setSelected] = useState(''), [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false), [exporting, setExporting] = useState(false), [error, setError] = useState('');
  const request = useRef(0);
  const loadList = useCallback(async () => {
    setLoading(true); setError('');
    try { const data = await apiRequest('/reports/list', token); setDrills(data.drills || []); }
    catch (err) { setError(err.message); } finally { setLoading(false); }
  }, [token]);
  useEffect(() => { loadList(); }, [loadList]);
  const load = async id => {
    setSelected(id); setReport(null); setError(''); const current = ++request.current;
    if (!id) return;
    setLoading(true);
    try { const data = await apiRequest(`/reports/report/${encodeURIComponent(id)}`, token); if (current === request.current) setReport(data.report); }
    catch (err) { if (current === request.current) setError(err.message); }
    finally { if (current === request.current) setLoading(false); }
  };
  const exportCsv = async () => {
    setExporting(true); setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/reports/export/csv/${encodeURIComponent(selected)}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error('The report could not be exported.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = url; link.download = `evacsense-drill-${selected}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { setError(err.message); } finally { setExporting(false); }
  };
  return <section className="panel padded"><div className="section-heading"><div><span className="eyebrow">DRILL RECORDS</span><h2>Evacuation reports</h2><p>Review recorded attendance and floor clearance for each drill.</p></div><button className="icon-button" aria-label="Refresh reports" onClick={loadList} disabled={loading}><RefreshCw size={17} /></button></div>
    <div className="report-toolbar"><label>Select a drill<select value={selected} onChange={e => load(e.target.value)} disabled={loading}><option value="">Choose a recorded drill</option>{drills.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>{report && <div><button className="button" onClick={exportCsv} disabled={exporting}><Download size={15} />{exporting ? 'Exporting…' : 'Export CSV'}</button><button className="button" onClick={() => window.print()}><Printer size={15} />Print report</button></div>}</div>
    {error && <div className="notice error" role="alert">{error}</div>}{loading && <p className="table-empty">Loading report data…</p>}
    {!loading && !report && <EmptyState title={drills.length ? 'Choose a drill to review' : 'No drill reports yet'}>Completed drill records and attendance will be available here.</EmptyState>}
    {report && <div className="report-body"><h2>{report.name}</h2><p className="muted small">Started: {report.activatedAt?.replace('T', ' ')} · {report.endedAt ? `Ended: ${report.endedAt.replace('T', ' ')}` : 'Still active'}</p><div className="report-stats">{[['Participants', report.totalParticipants], ['At assembly', report.evacuatedCount], ['Missing', report.missingCount], ['Recorded duration', report.clearTime]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div><h3>Floor clearance</h3><FloorClearances floors={report.floorClearance} /><h3>Arrival timeline</h3><div className="table-wrap"><table><thead><tr><th>Participant</th><th>Department</th><th>Elapsed time</th><th>Method</th></tr></thead><tbody>{(report.timeline || []).map((p, i) => <tr key={`${p.userId}-${i}`}><td><strong>{p.name}</strong><small>{p.userId}</small></td><td>{p.department}</td><td>{p.relativeTime}</td><td>{p.method}</td></tr>)}</tbody></table>{!report.timeline?.length && <p className="table-empty">No arrivals recorded.</p>}</div><h3>Distress records</h3>{report.distressLogs?.length ? <div className="table-wrap"><table><thead><tr><th>Participant</th><th>Location</th><th>Time</th></tr></thead><tbody>{report.distressLogs.map((p, i) => <tr key={i}><td>{p.name}</td><td>{p.location}</td><td>{p.timestamp?.replace('T', ' ')}</td></tr>)}</tbody></table></div> : <p className="muted small">No distress records for this drill.</p>}</div>}
  </section>;
}
