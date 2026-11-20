import React, { useEffect, useState } from 'react';
import { Radio, Save } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { HOSTED_BUILD } from '../config';

export default function AccessPointEditor({ token, nodes, building, selectedNode }) {
  const empty = { id: '', macAddress: '', ssid: '', building, floor: '', x: '', y: '', demoRoomId: null };
  const [anchors, setAnchors] = useState([]);
  const [form, setForm] = useState(empty);
  const [savedId, setSavedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    apiRequest('/nav/access-points', token)
      .then(data => { if (live) { setAnchors(data.accessPoints); setLoading(false); } })
      .catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [token, loadAttempt]);
  const buildings = [...new Set(nodes.filter(n => n.type !== 'assembly').map(n => n.building))].sort();
  const floors = [...new Set(nodes.filter(n => n.building === form.building && n.type !== 'assembly').map(n => n.floor))].sort((a, b) => a - b);
  const demoRooms = nodes.filter(n => n.type === 'room' && n.valid);
  const demoRoom = demoRooms.find(n => n.id === form.demoRoomId);
  const demoCount = new Set(anchors.filter(a => a.demoRoomId && a.building === demoRoom?.building && a.floor === demoRoom?.floor)
    .map(a => a.demoRoomId)).size;
  const campusCount = anchors.filter(a => !a.demoRoomId && a.building === form.building && Number(a.floor) === Number(form.floor)).length;
  const demo = form.demoRoomId != null;
  const update = (key, value) => setForm(f => ({ ...f, [key]: value }));
  const save = async event => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      const body = { id: form.id.trim().toUpperCase(), macAddress: form.macAddress.trim().toLowerCase(), ssid: form.ssid, demoRoomId: demo ? form.demoRoomId : null };
      if (!savedId && anchors.some(a => a.id === body.id)) throw new Error('This radio code is already in use. Select the existing radio to edit it.');
      if (!demo) Object.assign(body, { building: form.building, floor: Number(form.floor), x: Number(form.x), y: Number(form.y) });
      const data = await apiRequest(`/nav/access-points/${encodeURIComponent(body.id)}`, token, { method: 'PUT', body: JSON.stringify(body) });
      setAnchors(old => [...old.filter(a => a.id !== body.id), data.accessPoint]);
      setForm(data.accessPoint);
      setSavedId(body.id);
      setMessage(demo ? `Radio assigned to ${demoRoom.name}.` : 'Wi-Fi coordinate anchor saved.');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const removeDemoRadio = async () => {
    if (!window.confirm('Remove this demo radio? Room detection will pause until another pair is saved on this floor.')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await apiRequest(`/nav/access-points/${encodeURIComponent(savedId)}`, token, { method: 'DELETE' });
      setAnchors(old => old.filter(anchor => anchor.id !== savedId));
      setSavedId('');
      setForm({ ...empty, demoRoomId: '' });
      setMessage('Demo radio removed.');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const savedDemo = HOSTED_BUILD && anchors.some(anchor => anchor.id === savedId && anchor.demoRoomId);
  return <form onSubmit={save}>
    <p className="field-help"><Radio size={15} /> Register each router by the BSSID broadcast by its Wi-Fi radio.</p>
    <label>Registered radio<select disabled={busy || loading} value={savedId} onChange={e => {
      const ap = anchors.find(a => a.id === e.target.value);
      setSavedId(e.target.value);
      setForm(ap ? { ...ap, building: ap.building || building } : empty);
      setMessage('');
      setError('');
    }}><option value="">{loading ? 'Loading radios…' : 'Add a radio'}</option>{anchors.map(a => <option key={a.id} value={a.id}>{a.id} · {a.ssid || a.macAddress}{a.demoRoomId ? ` · ${a.demoRoomId} (demo)` : ` · F${a.floor}`}</option>)}</select></label>
    {error && <div className="notice error" role="alert">{error}{loading && <button type="button" onClick={() => { setError(''); setLoadAttempt(attempt => attempt + 1); }}>Retry</button>}</div>}
    {message && <div className="notice" role="status">{message}</div>}
    <label>Positioning mode<select disabled={busy} value={demo ? 'demo' : 'campus'} onChange={e => {
      if (e.target.value === 'demo') update('demoRoomId', demoRooms.find(n => n.id === selectedNode?.id)?.id || '');
      else setForm(f => ({ ...f, demoRoomId: null, x: '', y: '' }));
    }}>
      <option value="campus">Campus coordinate anchor</option><option value="demo">Two-router room demo</option>
    </select></label>
    <div className="form-grid"><label>Radio code<input required disabled={Boolean(savedId)} value={form.id} pattern={'[A-Za-z0-9_\\-]+'} placeholder={demo ? 'DEMO-A' : 'AP-WEST-4'} onChange={e => update('id', e.target.value)} /></label><label>Network name<input value={form.ssid} placeholder="Campus Wi-Fi" onChange={e => update('ssid', e.target.value)} /></label></div>
    <label>Wi-Fi BSSID<input required value={form.macAddress} placeholder="aa:bb:cc:dd:ee:ff" pattern="([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}" onChange={e => update('macAddress', e.target.value)} /></label>
    {demo ? <>
      <label>Room for this router<select required value={demoRoom?.id || ''} onChange={e => update('demoRoomId', e.target.value)}>
        <option value="">Select a room</option>
        {demoRooms.map(n => <option key={n.id} value={n.id}>{n.name} · {n.building} · Floor {n.floor}</option>)}
      </select></label>
      <p className="field-help">Assign one router to each of two rooms on the same floor. Keep both visible to the phone. EvacSense estimates a room when its signal is at least −70 dBm and leads by at least 8 dB.</p>
      {demoRoom && <p className="field-help">{demoCount === 2 ? 'Two demo radios saved on this floor. Ready for a phone test.' : `${demoCount} of 2 demo radios saved on this floor.`}</p>}
    </> : <>
    <div className="form-grid"><label>Building<select required value={form.building} onChange={e => { update('building', e.target.value); update('floor', ''); }}>{buildings.map(b => <option key={b}>{b}</option>)}</select></label><label>Floor<select required value={form.floor} onChange={e => update('floor', e.target.value)}><option value="">Select floor</option>{floors.map(f => <option key={f} value={f}>Floor {f}</option>)}</select></label></div>
    <fieldset><legend>Radio position on the plan</legend><div className="form-grid"><label>X coordinate<input required type="number" step="any" value={form.x} onChange={e => update('x', e.target.value)} /></label><label>Y coordinate<input required type="number" step="any" value={form.y} onChange={e => update('y', e.target.value)} /></label></div><p className="field-help">Use the same coordinates as the building map. Each floor needs at least three radios at different, noncollinear positions. Test the resulting Wi-Fi estimates on site.</p></fieldset>
    {form.floor !== '' && <p className="field-help">{campusCount} coordinate anchors assigned to this floor.</p>}
    </>}
    <footer>{savedDemo && <button type="button" className="button danger" disabled={busy} onClick={removeDemoRadio}>Remove demo radio</button>}
      <button className="button primary" disabled={busy || loading || (demo && !demoRoom)}><Save size={15} />{busy ? 'Working…' : 'Save Wi-Fi radio'}</button></footer>
  </form>;
}
