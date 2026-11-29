import React from 'react';

export default function CampusCheckpointEditor({ points, buildings, draft, onChoose, onChange, onSave, onDelete, onClose, busy, error }) {
  const located = [draft.x, draft.y].every(value => value !== '' && Number.isFinite(Number(value)));
  const guide = draft.guides[draft.guideBuilding] || [];
  const placed = points.filter(point => point.campusPosition);
  const indoorExits = points.filter(point => !point.campusPosition);
  const canDelete = onDelete && placed.some(point => point.id === draft.id);
  function removeGuidePoint(clear) {
    const guides = { ...draft.guides };
    if (clear || guide.length === 1) delete guides[draft.guideBuilding];
    else guides[draft.guideBuilding] = guide.slice(0, -1);
    onChange({ guides });
  }
  return <form id="campus-checkpoint-editor" className="campus-form campus-checkpoint-form" onSubmit={onSave}>
    <h3>Edit checkpoints</h3>
    <label>Checkpoint<select value={draft.id} onChange={event => onChoose(event.target.value)} disabled={busy}>
      <option value="">Add a checkpoint</option>
      {placed.map(point => <option value={point.id} key={point.id}>{point.name}</option>)}
      {!!indoorExits.length && <optgroup label="Indoor exits available for placement">
        {indoorExits.map(point => <option value={point.id} key={point.id}>{point.name}</option>)}
      </optgroup>}
    </select></label>
    <label>Checkpoint name<input required maxLength={120} value={draft.name} disabled={busy}
      onChange={event => onChange({ name: event.target.value })} /></label>
    <p className="field-help">{draft.guideBuilding ? 'Click the outdoor exit and each turn along the walkway. The guide ends at the checkpoint pin.'
      : 'Click an open area to place the checkpoint. Moving the pin clears its outdoor guides.'}</p>
    <details>
      <summary>Map coordinates</summary>
      <div className="form-grid">
        <label>Map X<input type="number" step="any" disabled={busy} value={draft.x}
          onChange={event => onChange({ x: event.target.value })} /></label>
        <label>Map Y<input type="number" step="any" disabled={busy} value={draft.y}
          onChange={event => onChange({ y: event.target.value })} /></label>
      </div>
    </details>
    <details className="checkpoint-buildings">
      <summary>Buildings served{draft.buildings.length > 0 && ` (${draft.buildings.length})`}</summary>
      <div>{buildings.map(building => <label key={building}><input type="checkbox" checked={draft.buildings.includes(building)}
        disabled={busy} onChange={event => onChange({ buildings: event.target.checked
          ? [...draft.buildings, building] : draft.buildings.filter(name => name !== building) })} />{building}</label>)}</div>
    </details>
    <details>
      <summary>Outdoor guide</summary>
      <label>Trace from building<select value={draft.guideBuilding} disabled={busy || !located}
        onChange={event => onChange({ guideBuilding: event.target.value })}>
        <option value="">Place or move checkpoint</option>
        {buildings.map(building => <option value={building} key={building}>{building}</option>)}
      </select></label>
      {draft.guideBuilding && <div className="row-actions">
        <button type="button" className="button compact" disabled={busy || !guide.length} onClick={() => removeGuidePoint(false)}>Undo point</button>
        <button type="button" className="button compact" disabled={busy || !guide.length} onClick={() => removeGuidePoint(true)}>Clear guide</button>
      </div>}
    </details>
    <details>
      <summary>Checkpoint Wi-Fi</summary>
      <p className="field-help">Use the BSSID of the router installed at this checkpoint. A strong scan unlocks student self check-in.</p>
      <label>Router BSSID<input autoComplete="off" placeholder="AA:BB:CC:DD:EE:FF" value={draft.bssid} disabled={busy}
        pattern="([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}" onChange={event => onChange({ bssid: event.target.value })} /></label>
      <label>Minimum signal (dBm)<input type="number" min="-80" max="-30" step="1" required={Boolean(draft.bssid)} value={draft.minimumRssi}
        disabled={busy || !draft.bssid} onChange={event => onChange({ minimumRssi: event.target.value })} /></label>
    </details>
    {error && <p className="notice error" role="alert">{error}</p>}
    <div className="row-actions campus-checkpoint-actions">
      <button type="submit" className="button primary" disabled={busy || !located || !draft.name.trim()}>{busy ? 'Saving…' : 'Save checkpoint'}</button>
      <button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button>
      {canDelete && <button type="button" className="button danger-outline" disabled={busy} onClick={() => onDelete(draft.id)}>Delete checkpoint</button>}
    </div>
  </form>;
}
