import React, { useEffect, useState } from 'react';
import { Building2, Layers, MapPin, Pencil, Plus, Search } from 'lucide-react';
import { campusCheckpoints, campusRoads, citReferenceDirectory } from '../lib/citCampus';
import BuildingScene from './BuildingScene';
import CampusCheckpointEditor from './CampusCheckpointEditor';

function FloorReference({ building, floor, loadPlan }) {
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    loadPlan(building, floor)
      .then(result => { if (current) setPlan(result); })
      .catch(err => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [building, floor, loadPlan]);
  if (error) return <p className="field-help" role="alert">{error}</p>;
  if (!plan) return <p className="field-help" role="status">Loading reference plan…</p>;
  return plan.image ? <img className="reference-plan" src={plan.image} alt={`Floor ${floor} posted plan for ${building}`} />
    : <p className="field-help" role="status">This floor has no reference plan on file.</p>;
}

const campusLevel = [1];

export default function CampusDirectory({ directory = citReferenceDirectory, nodes, selected, onSelect, loadPlan, onOpenModel, onAddBuilding, onSaveCheckpoint, onDeleteCheckpoint,
  guideBuilding, arrival, onCheckIn }) {
  const [query, setQuery] = useState('');
  const [floor, setFloor] = useState('all');
  const [spaceId, setSpaceId] = useState('');
  const [showSource, setShowSource] = useState(false);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [checkpointMessage, setCheckpointMessage] = useState('');
  const mappedNames = [...new Set(nodes.filter(node => node.type !== 'assembly').map(node => node.building))];
  const { buildings, references = {} } = directory;
  const checkpoints = campusCheckpoints(nodes);
  const selectedCheckpoint = checkpoints.find(point => point.id === selected);
  const roads = campusRoads(directory);
  const matchesBuilding = (entry, name) => entry?.name === name || references[entry?.id]?.aliases?.includes(name);
  const extras = mappedNames.filter(name => !buildings.some(entry => matchesBuilding(entry, name)));
  const entries = [...buildings, ...extras.map(name => ({ id: name, name }))];
  const entry = entries.find(item => item.id === selected);
  const reference = references[entry?.id];
  const mappedName = mappedNames.find(name => matchesBuilding(entry, name));
  const model = reference?.nodes ?? nodes.filter(node => node.building === mappedName && node.type !== 'assembly');
  const floors = [...new Set(model.map(node => node.floor).filter(Number.isInteger))].sort((a, b) => a - b);
  const floorName = level => reference?.floorNames?.[level] ?? `Floor ${level}`;
  const inside = floors.length > 0;
  const editing = !inside && onSaveCheckpoint && draft;
  const guideName = editing ? draft.guideBuilding : guideBuilding;
  const canonical = buildings.find(item => matchesBuilding(item, guideName))?.name || guideName;
  const vertices = editing ? draft.guides[guideName] : selectedCheckpoint?.campusGuides?.[canonical];
  const pin = editing ? { x: draft.x, y: draft.y } : selectedCheckpoint?.campusPosition;
  const guide = vertices?.length && pin && pin.x !== '' && pin.y !== '' ? [...vertices, [Number(pin.x), Number(pin.y)]] : [];
  const draftId = draft?.id || 'new-checkpoint';
  const markers = editing ? checkpoints.filter(point => point.id !== draftId) : checkpoints;
  if (editing && [draft.x, draft.y].every(value => value !== '' && Number.isFinite(Number(value)))) {
    markers.push({ id: draftId, name: draft.name.trim() || 'New checkpoint', campusPosition: { x: Number(draft.x), y: Number(draft.y) } });
  }
  const visibleSpaces = model.filter(node => floor === 'all' || node.floor === Number(floor));
  const selectedSpace = visibleSpaces.find(node => node.id === spaceId);
  const savedRoom = selectedSpace && nodes.find(node => node.building === mappedName && node.id === selectedSpace.id);
  const matches = item => `${item.id} ${item.name}`.toLowerCase().includes(query.trim().toLowerCase());

  const choose = id => {
    onSelect(id);
    setFloor('all');
    setSpaceId('');
    setShowSource(false);
  };
  const chooseFloor = value => {
    setFloor(value);
    setShowSource(false);
  };

  const editCheckpoint = (id = '') => {
    const point = nodes.find(node => node.id === id && id.startsWith('EXIT-'));
    setDraft({ id: point?.id || '', name: point?.name || '', x: point?.campusPosition?.x ?? '',
      y: point?.campusPosition?.y ?? '', buildings: point?.campusBuildings || [], guides: point?.campusGuides || {},
      guideBuilding: '', bssid: point?.checkpointWifi?.bssid || '', minimumRssi: point?.checkpointWifi?.minimumRssi ?? -60 });
    setSaveError('');
    setCheckpointMessage('');
  };
  const changeDraft = values => {
    setDraft(current => ({
      ...current,
      ...(Object.hasOwn(values, 'x') || Object.hasOwn(values, 'y') ? { guides: {} } : {}),
      ...values,
    }));
    setSaveError('');
  };
  function placeOnMap(x, y) {
    const point = [Number(x.toFixed(3)), Number(y.toFixed(3))];
    if (!draft.guideBuilding) {
      changeDraft({ x: point[0], y: point[1] });
      return;
    }
    const path = draft.guides[draft.guideBuilding] || [];
    if (path.length < 30) changeDraft({ guides: { ...draft.guides, [draft.guideBuilding]: [...path, point] } });
  }
  async function saveCheckpoint(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const node = await onSaveCheckpoint(draft);
      choose(node.id);
      setDraft(null);
    } catch (failure) {
      setSaveError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  async function deleteCheckpoint(id) {
    const point = checkpoints.find(item => item.id === id);
    if (saving || !point || !window.confirm(`Delete “${point.name}” from the campus map? Its Wi-Fi assignment will be released.`)) return;
    setSaving(true);
    setSaveError('');
    setCheckpointMessage('');
    try {
      await onDeleteCheckpoint(id);
      choose('');
      setDraft(null);
      setCheckpointMessage(`${point.name} was deleted from the campus map.`);
    } catch (failure) {
      setSaveError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  return <section className="panel campus-viewer" aria-label="Campus directory"
    onKeyDown={event => { if (editing && !saving && event.key === 'Escape') setDraft(null); }}>
    <header className="campus-viewer-header">
      <div className="campus-detail-heading"><Building2 size={22} /><div>
        <h2>{inside ? entry.name : directory.name}</h2>
        {inside && entry.footprint && <p>{entry.id} · {floors.length} {floors.length === 1 ? 'floor' : 'floors'}</p>}
      </div></div>
      <div className="row-actions">
        {!editing && (entry || selectedCheckpoint) && <button type="button" className="button compact" onClick={() => choose('')}>Back to campus</button>}
        {!inside && onSaveCheckpoint && <button type="button" className="button compact primary" aria-expanded={Boolean(editing)}
          aria-controls={editing ? 'campus-checkpoint-editor' : undefined} disabled={saving}
          onClick={() => editing ? setDraft(null) : editCheckpoint(selectedCheckpoint?.id)}>
          <MapPin size={15} />{editing ? 'Exit checkpoint editing' : 'Edit checkpoints'}
        </button>}
      </div>
    </header>
    {inside && <div className="campus-floor-switch" aria-label="Select floor">
      <button type="button" className="button compact" aria-pressed={floor === 'all'} onClick={() => chooseFloor('all')}>All floors</button>
      {floors.map(level => <button type="button" className="button compact" key={level} aria-pressed={Number(floor) === level}
        onClick={() => chooseFloor(String(level))}>{floorName(level)}</button>)}
    </div>}
    <div className="campus-viewer-layout">
      <div key={inside ? entry.id : 'campus'} className="campus-scene map-center scene-transition">
        <BuildingScene key={inside ? entry.id : 'campus'} nodes={inside ? model : buildings}
          floor={inside ? floor : '1'} floors={inside ? floors : campusLevel}
          selected={inside ? spaceId : editing ? draftId : selected} onSelect={inside ? setSpaceId : choose}
          onFloorChange={chooseFloor} showLabels campus={!inside} reference={Boolean(reference) || !inside} floorVoids={reference?.floorVoids}
          roads={roads} checkpoints={markers} interactive={!editing} campusGuide={guide} tracingGuide={Boolean(editing && draft.guideBuilding)}
          occupiedCheckpointId={arrival?.id}
          onPickPoint={editing && !saving ? placeOnMap : undefined}
          onSelectCheckpoint={editing ? (saving ? undefined : id => { if (id !== draftId) editCheckpoint(id); }) : choose} />
        {!inside && <div className="campus-map-key">
          {roads.length > 0 && <span><i />Roads</span>}
          {roads.some(road => road.kind === 'path') && <span><i className="path-key" />Walkways</span>}
          <span><MapPin size={14} />Checkpoint</span>
          {guide.length > 0 && <span><i className="legend-route" />Outdoor guide</span>}
        </div>}
      </div>
      <aside className="campus-viewer-sidebar">
        {checkpointMessage && <p className="notice success" role="status">{checkpointMessage}</p>}
        {editing ? <CampusCheckpointEditor draft={draft} busy={saving} error={saveError}
          points={nodes.filter(node => node.id.startsWith('EXIT-'))} buildings={[...new Set(buildings.map(item => item.name))].sort()}
          onChoose={editCheckpoint} onChange={changeDraft} onSave={saveCheckpoint}
          onDelete={onDeleteCheckpoint ? deleteCheckpoint : undefined} onClose={() => setDraft(null)} /> : inside ? <>
          <h3>Spaces</h3>
          {selectedSpace && <div className="campus-selected-space" aria-live="polite">
            <strong>{selectedSpace.name}</strong>
            <small>{floorName(selectedSpace.floor)}</small>
            {savedRoom && onOpenModel && <button className="text-button" onClick={() => onOpenModel(mappedName, savedRoom.id)}>Open room in routing model</button>}
          </div>}
          <div className="campus-building-results" aria-label="Spaces in building">
            {visibleSpaces.map(space => <button key={space.id} className="campus-entry" aria-pressed={space.id === spaceId}
              onClick={() => setSpaceId(space.id)}><span>{space.name}</span><small>F{space.floor}</small></button>)}
          </div>
          {reference?.nodes && <p className="field-help">Space and stair positions are approximate. {mappedName
            ? 'Use the saved routing model for drill guidance.' : 'Follow posted signs and campus staff for evacuation guidance.'}</p>}
          {mappedName && onOpenModel && <button className="button compact" onClick={() => onOpenModel(mappedName)}><Layers size={15} />Open routing model</button>}
          {floor !== 'all' && loadPlan && reference?.postedPlan !== false && <button className="text-button" aria-expanded={showSource} onClick={() => setShowSource(value => !value)}>
            {showSource ? 'Hide posted plan' : 'View posted plan'}
          </button>}
        </> : <>
          {selectedCheckpoint && <div className="campus-selected-space" aria-live="polite">
            <strong>{selectedCheckpoint.name}</strong>
            <small>{selectedCheckpoint.campusBuildings?.join(', ') || 'Campus checkpoint'}</small>
            {guideBuilding && !guide.length && <small>Follow posted campus directions to the green checkpoint pin.</small>}
            {arrival?.id === selectedCheckpoint.id && <>
              <small>{arrival.confirmed ? 'Check-in confirmed' : arrival.requested ? 'Waiting for staff confirmation' : 'Checkpoint Wi-Fi detected'}</small>
              {!arrival.confirmed && !arrival.requested && onCheckIn && <button type="button" className="button primary compact" onClick={onCheckIn}>Check in here</button>}
            </>}
          </div>}
          {checkpoints.length > 0 && <div className="campus-checkpoint-list" aria-label="Campus checkpoints">
            <h3>Checkpoints</h3>
            {checkpoints.map(point => <button key={point.id} className="campus-entry" aria-pressed={point.id === selected}
              onClick={() => choose(point.id)}><MapPin size={14} /><span>{point.name}</span></button>)}
          </div>}
          <h3>Buildings and facilities</h3>
          {entry && <div className="campus-plan-unavailable"><h3>{entry.id} · {entry.name}</h3><p>Floor plan pending</p>
            {onAddBuilding && <button className="button compact" onClick={() => onAddBuilding(entry.name)}><Plus size={15} />Set up building</button>}
          </div>}
          <label className="search-field"><Search size={16} /><input type="search" aria-label="Find a campus building" placeholder="Search by name or code" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <div className="campus-building-results" aria-label="Buildings and facilities">
            {entries.filter(matches).map(item => <button key={item.id} className="campus-entry" aria-pressed={item.id === selected} onClick={() => choose(item.id)}>
              {item.footprint && <strong>{item.id}</strong>}<span>{item.name}</span>
            </button>)}
            {!entries.some(matches) && <p className="field-help">No buildings match your search.</p>}
          </div>
          {onOpenModel && <button className="text-button" onClick={() => onOpenModel(mappedNames[0] || '')}><Pencil size={14} />Open saved routing model</button>}
        </>}
      </aside>
    </div>
    {inside && showSource && <div className="campus-reference-source">
      <FloorReference key={`${entry.id}:${floor}`} building={mappedName || entry.name} floor={Number(floor)} loadPlan={loadPlan} />
    </div>}
  </section>;
}
