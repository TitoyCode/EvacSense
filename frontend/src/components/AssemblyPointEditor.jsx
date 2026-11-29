import React, { useState } from 'react';
import { X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { getBuildings, normalizeNode } from '../lib/mapGeometry';
import BuildingScene from './BuildingScene';

export default function AssemblyPointEditor({ token, nodes: rawNodes, onClose, onSaved }) {
  const nodes = rawNodes.map(normalizeNode);
  const points = nodes.filter(node => node.type === 'assembly' && !node.checkpointOnly);
  const buildings = getBuildings(nodes);
  const [pointId, setPointId] = useState('');
  const [assigned, setAssigned] = useState([]);
  const [anchorId, setAnchorId] = useState('');
  const [position, setPosition] = useState({ x: '', y: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const point = points.find(node => node.id === pointId);
  const anchor = nodes.find(node => node.id === anchorId);
  const stage = anchor || point;
  const showPreview = anchor && position.x !== '' && position.y !== '';
  const stageNodes = stage ? nodes.filter(node => node.building === stage.building && node.floor === stage.floor && (!showPreview || node.id !== pointId)) : [];
  if (showPreview) {
    const x = Number(position.x), y = Number(position.y);
    stageNodes.push({ ...point, building: stage.building, floor: stage.floor, valid: true, footprint: null,
      xMin: x - 2, xMax: x + 2, yMin: y - 2, yMax: y + 2 });
  }

  function selectPoint(id) {
    setPointId(id);
    setAssigned(points.find(node => node.id === id)?.assignedBuildings || []);
    setAnchorId(''); setPosition({ x: '', y: '' }); setError('');
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await apiRequest(`/nav/assembly/${encodeURIComponent(pointId)}`, token, { method: 'PUT', body: JSON.stringify({
        assignedBuildings: assigned,
        ...(anchor && { position: { anchorId, x: Number(position.x), y: Number(position.y) } }),
      }) });
      await onSaved();
      onClose();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <div className="modal-backdrop"><section className="modal assembly-editor" role="dialog" aria-modal="true" aria-labelledby="assembly-editor-title"
    onKeyDown={event => { if (event.key === 'Escape' && !busy) onClose(); }}>
    <header><h2 id="assembly-editor-title">Indoor assembly routes</h2><button className="icon-button" aria-label="Close" disabled={busy} onClick={onClose}><X size={18} /></button></header>
    <form className="campus-form" onSubmit={save}>
      <label>Assembly point<select autoFocus value={pointId} onChange={event => selectPoint(event.target.value)} required>
        <option value="">Select an assembly point</option>{points.map(node => <option value={node.id} key={node.id}>{node.name} · {node.building}</option>)}
      </select></label>
      {!points.length && <p className="field-help">Ask the System Admin to publish an assembly point on the campus map.</p>}
      {point && <>
        <fieldset><legend>Buildings assigned to this point</legend><p className="field-help">Leave all buildings unchecked to keep this point available for unassigned buildings.</p>
          <div className="assembly-buildings">{buildings.map(building => <label key={building}>
            <input type="checkbox" checked={assigned.includes(building)} onChange={event => setAssigned(values => event.target.checked
              ? [...values, building] : values.filter(value => value !== building))} />{building}
          </label>)}</div>
        </fieldset>
        <label>Connect the moved point to a mapped space<select value={anchorId} onChange={event => {
          setAnchorId(event.target.value); setPosition({ x: '', y: '' });
        }}><option value="">Keep the current location</option>
          {buildings.map(building => <optgroup key={building} label={building}>{nodes.filter(node => node.valid && node.type !== 'assembly' && node.building === building)
            .map(node => <option key={node.id} value={node.id}>{node.name} · Floor {node.floor}</option>)}</optgroup>)}
        </select></label>
        {anchor && <><p className="field-help">Click the new assembly location on the map. Choose a connection with a walkable path to that location.</p>
          <div className="form-grid"><label>Map X coordinate<input type="number" step="any" value={position.x} required onChange={event => setPosition(old => ({ ...old, x: event.target.value }))} /></label>
            <label>Map Y coordinate<input type="number" step="any" value={position.y} required onChange={event => setPosition(old => ({ ...old, y: event.target.value }))} /></label></div>
        </>}
        <div className="assembly-preview"><BuildingScene key={`${stage.building}:${stage.floor}`} nodes={stageNodes} floor={String(stage.floor)} floors={[stage.floor]}
          selected={pointId} onSelect={() => {}} onFloorChange={() => {}} showLabels showConnections={false} interactive={false}
          onPickPoint={anchor ? (x, y) => setPosition({ x: x.toFixed(2), y: y.toFixed(2) }) : undefined} /></div>
      </>}
      {error && <div className="notice error" role="alert">{error}</div>}
      <footer><button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button primary" disabled={!point || busy}>{busy ? 'Saving…' : 'Save assembly point'}</button></footer>
    </form>
  </section></div>;
}
