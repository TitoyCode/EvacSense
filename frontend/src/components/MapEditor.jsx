import React, { useState } from 'react';
import { Plus, Save, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import AccessPointEditor from './AccessPointEditor';

export default function MapEditor({ token, nodes, edges, building, selectedNode, initialMode, onClose, onSaved }) {
  const [mode, setMode] = useState(initialMode);
  const [editing, setEditing] = useState(Boolean(selectedNode));
  const [form, setForm] = useState(selectedNode || { id: '', name: '', building, floor: 1, xMin: 0, xMax: 10, yMin: 0, yMax: 8 });
  const [measuredDoor, setMeasuredDoor] = useState(selectedNode?.doorX != null && selectedNode?.doorY != null);
  const [edge, setEdge] = useState({ fromNodeId: selectedNode?.id || '', toNodeId: '', weight: 5 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const connected = edges.filter(link => [link.fromNodeId, link.toNodeId].includes(edge.fromNodeId));
  const connectedId = link => link.fromNodeId === edge.fromNodeId ? link.toNodeId : link.fromNodeId;
  const update = (key, value) => setForm(f => ({ ...f, [key]: value }));
  const changeTab = tab => { setMode(tab); setError(''); setMessage(''); };
  const submit = async e => {
    e.preventDefault(); setError(''); setMessage(''); setBusy(true);
    try {
      if (mode === 'space') {
        const body = { id: form.id.trim().toUpperCase(), name: form.name.trim(), building: form.building.trim(), floor: Number(form.floor), xMin: Number(form.xMin), xMax: Number(form.xMax), yMin: Number(form.yMin), yMax: Number(form.yMax) };
        if (body.xMin >= body.xMax || body.yMin >= body.yMax) throw new Error('Maximum coordinates must be greater than minimum coordinates.');
        if (!Number.isInteger(body.floor)) throw new Error('Enter a whole number for the floor.');
        body.doorX = measuredDoor ? Number(form.doorX) : null;
        body.doorY = measuredDoor ? Number(form.doorY) : null;
        if (measuredDoor) {
          const within = body.doorX >= body.xMin && body.doorX <= body.xMax && body.doorY >= body.yMin && body.doorY <= body.yMax;
          const onWall = [Math.abs(body.doorX - body.xMin), Math.abs(body.doorX - body.xMax), Math.abs(body.doorY - body.yMin), Math.abs(body.doorY - body.yMax)].some(v => v < 0.001);
          if (!within || !onWall) throw new Error('Place the doorway on a boundary of this space.');
        }
        await apiRequest(editing ? `/nav/nodes/${encodeURIComponent(form.id)}` : '/nav/nodes', token, { method: editing ? 'PUT' : 'POST', body: JSON.stringify(body) });
      } else {
        if (edge.fromNodeId === edge.toNodeId) throw new Error('Select two different spaces.');
        await apiRequest('/nav/edges', token, { method: 'POST', body: JSON.stringify({ ...edge, weight: Number(edge.weight) }) });
      }
      await onSaved();
      if (mode === 'space') onClose();
      else {
        setEdge(previous => ({ ...previous, toNodeId: '' }));
        setMessage('Pathway saved. You can add another connection from this space.');
      }
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section className="modal" role="dialog" aria-modal="true" aria-labelledby="editor-title" onKeyDown={e => { if (e.key === 'Escape' && !busy) onClose(); }}>
      <header><div><span className="eyebrow">BUILDING CONFIGURATION</span><h2 id="editor-title">Map editor</h2></div><button className="icon-button" aria-label="Close editor" onClick={onClose} disabled={busy}><X size={20} /></button></header>
      <div className="segmented editor-tabs"><button disabled={busy} className={mode === 'space' ? 'selected' : ''} onClick={() => changeTab('space')}>Spaces & geometry</button><button disabled={busy} className={mode === 'edge' ? 'selected' : ''} onClick={() => changeTab('edge')}>Route connection</button><button disabled={busy} className={mode === 'wifi' ? 'selected' : ''} onClick={() => changeTab('wifi')}>Wi-Fi positioning</button></div>
      {error && <div className="notice error" role="alert">{error}</div>}
      {message && <div className="notice" role="status">{message}</div>}
      {mode === 'wifi' ? <AccessPointEditor token={token} nodes={nodes} building={building} selectedNode={selectedNode} /> : <form onSubmit={submit}>
        {mode === 'space' ? <>
          {selectedNode && <label className="check-label"><input type="checkbox" checked={editing} onChange={e => { setEditing(e.target.checked); if (!e.target.checked) update('id', ''); else setForm(selectedNode); }} />Edit selected space</label>}
          <div className="form-grid"><label>Space code<input autoFocus required disabled={editing} value={form.id} placeholder="ROOM-501" onChange={e => update('id', e.target.value)} pattern="[A-Za-z0-9_-]+" /></label><label>Floor<input required type="number" step="1" value={form.floor} onChange={e => update('floor', e.target.value)} /></label></div>
          <p className="field-help">Use ROOM-, CORRIDOR-, STAIR-, or EXIT- prefixes. EXIT- marks an assembly destination used by routing.</p>
          <label>Space name<input required value={form.name} onChange={e => update('name', e.target.value)} placeholder="Computer laboratory" /></label>
          <label>Building<input required list="building-options" value={form.building} onChange={e => update('building', e.target.value)} placeholder="Building name" /></label>
          <datalist id="building-options">{[...new Set(nodes.map(n => n.building))].map(b => <option key={b} value={b} />)}</datalist>
          <fieldset><legend>Plan boundaries</legend><p className="field-help">Use the same coordinate system as your floor plan. All four boundaries are saved and rendered directly.</p><div className="form-grid">{['xMin', 'xMax', 'yMin', 'yMax'].map(key => <label key={key}>{({ xMin: 'Minimum X', xMax: 'Maximum X', yMin: 'Minimum Y', yMax: 'Maximum Y' })[key]}<input required type="number" step="any" value={form[key]} onChange={e => update(key, e.target.value)} /></label>)}</div></fieldset>
          <fieldset><legend>Evacuation doorway</legend><label className="check-label"><input type="checkbox" checked={measuredDoor} onChange={e => setMeasuredDoor(e.target.checked)} />Use a measured doorway position</label>{measuredDoor ? <><div className="form-grid"><label>Doorway X<input required type="number" step="any" value={form.doorX ?? ''} onChange={e => update('doorX', e.target.value)} /></label><label>Doorway Y<input required type="number" step="any" value={form.doorY ?? ''} onChange={e => update('doorY', e.target.value)} /></label></div><p className="field-help">Use the actual exit doorway on a wall boundary. Walking guidance will leave this space through that point.</p></> : <p className="field-help">The map estimates a doorway facing a connected walkway. Record the actual doorway here to align guidance with the physical building.</p>}</fieldset>
        </> : <>
          <p className="field-help">Connect spaces that have a traversable link in the building. Connections work in both directions. Verify each connection against the physical plan.</p>
          <label>From space<select required disabled={busy} value={edge.fromNodeId} onChange={e => setEdge(v => ({ ...v, fromNodeId: e.target.value, toNodeId: '' }))}><option value="">Select a space</option>{nodes.map(n => <option key={n.id} value={n.id}>{n.name} · F{n.floor} · {n.building}</option>)}</select></label>
          {edge.fromNodeId && !!connected.length && <div className="field-help">Connected spaces<ul>{connected.map(link => <li key={link.id}>{nodes.find(n => n.id === connectedId(link))?.name || connectedId(link)} · {link.isBlocked ? 'Blocked' : 'Available'} · Cost {link.weight}</li>)}</ul></div>}
          <label>To space<select required disabled={busy || !edge.fromNodeId} value={edge.toNodeId} onChange={e => setEdge(v => ({ ...v, toNodeId: e.target.value }))}><option value="">Select a space</option>{nodes.filter(n => n.id !== edge.fromNodeId && !connected.some(link => connectedId(link) === n.id)).map(n => <option key={n.id} value={n.id}>{n.name} · F{n.floor} · {n.building}</option>)}</select></label>
          <label>Route cost<input required type="number" min="0.01" step="any" value={edge.weight} onChange={e => setEdge(v => ({ ...v, weight: e.target.value }))} /></label><p className="field-help">Routing selects the lowest total cost. Use a consistent cost scale across the map.</p>
        </>}
        <footer><button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button primary" disabled={busy}>{mode === 'space' ? <Save size={16} /> : <Plus size={16} />}{busy ? 'Saving…' : 'Save to building map'}</button></footer>
      </form>}
    </section>
  </div>;
}
