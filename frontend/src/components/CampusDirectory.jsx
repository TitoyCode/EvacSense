import React, { useEffect, useState } from 'react';
import { Building2, Layers, Pencil, Plus, Search } from 'lucide-react';
import { citReferenceDirectory } from '../lib/citCampus';
import BuildingScene from './BuildingScene';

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

export default function CampusDirectory({ directory = citReferenceDirectory, nodes, selected, onSelect, loadPlan, onOpenModel, onAddBuilding }) {
  const [query, setQuery] = useState('');
  const [floor, setFloor] = useState('all');
  const [spaceId, setSpaceId] = useState('');
  const [showSource, setShowSource] = useState(false);
  const mappedNames = [...new Set(nodes.filter(node => node.type !== 'assembly').map(node => node.building))];
  const { buildings, references = {} } = directory;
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

  return <section className="panel campus-viewer" aria-label="Campus directory">
    <header className="campus-viewer-header">
      <div className="campus-detail-heading"><Building2 size={22} /><div>
        <h2>{inside ? entry.name : directory.name}</h2>
        {inside && entry.footprint && <p>{entry.id} · {floors.length} floors</p>}
      </div></div>
      {entry && <button className="button compact" onClick={() => choose('')}>Back to campus</button>}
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
          selected={inside ? spaceId : selected} onSelect={inside ? setSpaceId : choose}
          onFloorChange={chooseFloor} showLabels campus={!inside} reference={Boolean(reference) || !inside} floorVoids={reference?.floorVoids} />
      </div>
      <aside className="campus-viewer-sidebar">
        {inside ? <>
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
          {reference && <p className="field-help">Room and stair positions are approximate. Use the saved routing model for drill guidance.</p>}
          {mappedName && onOpenModel && <button className="button compact" onClick={() => onOpenModel(mappedName)}><Layers size={15} />Open routing model</button>}
          {floor !== 'all' && loadPlan && <button className="text-button" aria-expanded={showSource} onClick={() => setShowSource(value => !value)}>
            {showSource ? 'Hide posted plan' : 'View posted plan'}
          </button>}
        </> : <>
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
