import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Wifi } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { getBuildings, getBounds, normalizeNode } from '../lib/mapGeometry';
import { campusRoads, citReferenceDirectory } from '../lib/citCampus';
import BuildingScene from './BuildingScene';
import CampusDirectory from './CampusDirectory';

export default function FloorWifiSetup({ token, nodes: rawNodes, directory: campusDirectory, loading, error: mapError }) {
  const [registry, setRegistry] = useState(null);
  const [error, setError] = useState('');
  const [building, setBuilding] = useState('');
  const [floor, setFloor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('floors');
  const [extraFloors, setExtraFloors] = useState({});
  const [floorNumber, setFloorNumber] = useState('');
  const [pointId, setPointId] = useState('');
  const [placing, setPlacing] = useState(false);
  const [search, setSearch] = useState('');
  const request = useRef(0);
  const refresh = useCallback(async signal => {
    const revision = ++request.current;
    try {
      const result = await apiRequest('/nav/floor-wifi', token, { signal });
      if (!signal?.aborted && revision === request.current) { setRegistry(result); setError(''); }
    } catch (failure) {
      if (!signal?.aborted && revision === request.current) setError(failure.message);
    }
  }, [token]);
  useEffect(() => {
    const controller = new AbortController();
    const revalidate = () => refresh(controller.signal);
    revalidate();
    const timer = setInterval(revalidate, 15000);
    window.addEventListener('focus', revalidate);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener('focus', revalidate); };
  }, [refresh]);

  const acceptChanges = result => {
    ++request.current;
    setRegistry(previous => ({ ...previous, ...result }));
    setError('');
  };

  const radios = registry?.accessPoints ?? [];
  const demoRadios = registry?.demoRadios ?? [];
  const checkpoints = registry?.checkpoints ?? [];
  const directoryData = registry?.campusDirectory ?? campusDirectory;
  const directory = directoryData === true ? citReferenceDirectory : directoryData;
  const graph = rawNodes.map(normalizeNode);
  const nodes = graph.filter(node => node.valid && node.type !== 'assembly');
  const mappedBuildings = getBuildings(nodes);
  const existingNames = [...new Set([...mappedBuildings, ...radios.map(radio => radio.building)])];
  const directoryOptions = (directory?.buildings || []).map(entry => {
    const aliases = directory.references?.[entry.id]?.aliases || [];
    const relatedNames = [entry.name, ...aliases];
    const name = mappedBuildings.find(name => relatedNames.includes(name))
      || existingNames.find(name => relatedNames.includes(name)) || entry.name;
    return { name, label: `${entry.id} · ${entry.name}`, reference: directory.references?.[entry.id] };
  });
  const buildings = [...directoryOptions, ...existingNames.filter(name => !directoryOptions.some(entry => entry.name === name))
    .map(name => ({ name, label: name }))];
  const visibleBuildings = buildings.filter(entry => entry.label.toLowerCase().includes(search.trim().toLowerCase()));
  const selectedBuilding = buildings.find(entry => entry.name === building) ?? buildings[0];
  const activeBuilding = selectedBuilding?.name;
  const spaces = nodes.filter(node => node.building === activeBuilding);
  const reference = selectedBuilding?.reference?.nodes || [];
  const floors = [...new Set([
    ...spaces.map(node => node.floor), ...reference.map(node => node.floor),
    ...radios.filter(radio => radio.building === activeBuilding).map(radio => radio.floor), ...(extraFloors[activeBuilding] || []),
  ])].filter(Number.isInteger).sort((a, b) => a - b);
  const activeFloor = floors.includes(floor) ? floor : floors[0];
  const mapped = spaces.filter(node => node.floor === activeFloor);
  const floorSpaces = mapped.length ? mapped : reference.filter(node => node.floor === activeFloor && node.valid);
  const onFloor = level => radios.filter(radio => radio.building === activeBuilding && radio.floor === level);
  const assigned = onFloor(activeFloor);
  const saved = assigned.find(radio => radio.floorWifi) || (assigned.length === 1 ? assigned[0] : null);
  const checkpoint = checkpoints.find(point => point.id === pointId) || checkpoints[0];

  function addFloor(event) {
    event.preventDefault();
    const number = Number(floorNumber);
    if (!floorNumber.trim() || !Number.isInteger(number) || Math.abs(number) > 999) return;
    setExtraFloors(previous => ({ ...previous, [activeBuilding]: [...new Set([...(previous[activeBuilding] || []), number])] }));
    setFloor(number); setFloorNumber('');
  }

  async function savePoint(draft) {
    const { id, name, x, y, buildings, guides, bssid, minimumRssi } = draft;
    const result = await apiRequest(id ? `/nav/assembly/${encodeURIComponent(id)}` : '/nav/assembly', token, {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify({ name, campusPosition: { x: Number(x), y: Number(y) }, campusBuildings: buildings, campusGuides: guides,
        checkpointWifi: bssid.trim() ? { bssid, minimumRssi: Number(minimumRssi) } : null }),
    });
    setPointId(result.node.id);
    await refresh();
    return result.node;
  }

  async function removePoint(id) {
    setBusy(true);
    try {
      const result = await apiRequest(`/nav/assembly/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
      ++request.current;
      setRegistry(previous => ({ ...previous, checkpoints: previous.checkpoints.filter(point => point.id !== result.removedId) }));
      await refresh();
    } finally { setBusy(false); }
  }

  const floorSettings = activeBuilding ? <>
    <h3>{selectedBuilding.label}</h3>
    <div className="floor-wifi-levels" aria-label="Select a floor">{floors.map(level => {
      const count = onFloor(level).length;
      return <button type="button" className={`button ${activeFloor === level ? 'primary' : ''}`} aria-pressed={activeFloor === level}
        key={level} disabled={busy} onClick={() => setFloor(level)}><strong>Floor {level}</strong><span>{count === 1 ? 'Router assigned' : count ? `${count} radios` : 'Needs router'}</span></button>;
    })}</div>
    <form className="floor-wifi-add" onSubmit={addFloor}>
      <label>Floor number<input type="number" min="-999" max="999" step="1" required value={floorNumber} disabled={busy}
        onChange={event => setFloorNumber(event.target.value)} /></label>
      <button className="button compact" disabled={busy || !floorNumber.trim()}>Add floor</button>
    </form>
    {activeFloor === undefined ? <p>Add an existing floor in this building to assign its router.</p>
      : assigned.length > 1 && !saved ? <p>System Admin can consolidate this floor’s radios in <strong>Map configuration → Edit map → Wi-Fi positioning</strong>.</p>
      : <FloorRouter key={JSON.stringify([activeBuilding, activeFloor])} token={token} building={activeBuilding} floor={activeFloor}
        spaces={floorSpaces} usesReference={!mapped.length && floorSpaces.length > 0} saved={saved} radios={radios} demoRadios={demoRadios} checkpoints={checkpoints}
        busy={busy} onBusy={setBusy} onSave={acceptChanges} onReload={refresh} />}
  </> : <p>Publish a campus building to start assigning floor routers.</p>;

  const checkpointSettings = placing && directory ? <>
    <button type="button" className="button compact campus-back" disabled={busy}
      onClick={() => setPlacing(false)}>Back to router setup</button>
    <CampusDirectory directory={directory} nodes={[
      ...graph.filter(node => !node.campusPosition), ...checkpoints,
    ]} selected={checkpoint?.id || ''} onSelect={setPointId} onSaveCheckpoint={savePoint} onDeleteCheckpoint={removePoint} />
  </> : checkpoint ? <>
    <h3>{checkpoint.name}</h3>
    {!!directory?.buildings?.length && <div className="assembly-preview floor-wifi-campus-map"><BuildingScene nodes={directory.buildings}
      checkpoints={checkpoints} selected={checkpoint.id} onSelectCheckpoint={busy ? undefined : setPointId}
      roads={campusRoads(directory)} floor="1" floors={[1]} campus startFlat showLabels interactive={false} /></div>}
    <FloorRouter key={checkpoint.id} token={token} checkpoint={checkpoint} radios={radios} demoRadios={demoRadios} checkpoints={checkpoints}
      busy={busy} onBusy={setBusy} onSave={acceptChanges} onReload={refresh} />
  </> : <p>Place a check-in location on the campus map to assign its router.</p>;

  return <section className="panel padded floor-wifi">
    <h2><Wifi size={20} /> Campus Wi-Fi setup</h2>
    <p>Connect an Android phone to the router. In EvacSense, open <strong>Connection settings → Read connected router</strong> and copy its BSSID.</p>
    {(mapError || error) && <div className="notice error" role="alert">{mapError || error}
      {error && <button type="button" className="button compact" onClick={() => refresh()}>Retry</button>}</div>}
    {(!registry || loading) && !error && <p role="status">Loading floors and routers…</p>}
    {registry && <div className="floor-wifi-layout">
      <aside className="floor-wifi-directory" aria-label="Campus Wi-Fi locations">
        <section aria-labelledby="wifi-checkin-list">
          <h3 id="wifi-checkin-list">Evacuation points ({checkpoints.length})</h3>
          <ul className="floor-wifi-list">
            {checkpoints.map(point => <li key={point.id}><button type="button" className="campus-entry"
              aria-pressed={view === 'checkpoints' && checkpoint?.id === point.id} disabled={busy}
              onClick={() => { setPointId(point.id); setView('checkpoints'); setPlacing(false); }}>
              <span>{point.name}</span><small>{point.checkpointWifi ? 'Router assigned' : 'Needs router'}</small>
            </button></li>)}
          </ul>
          {directory && <button type="button" className="text-button" disabled={busy}
            onClick={() => { setView('checkpoints'); setPlacing(true); }}>Place or move a check-in location</button>}
          {!checkpoints.length && <p className="field-help">No evacuation points have been placed on the campus map.</p>}
        </section>
        <section aria-labelledby="wifi-building-list">
          <h3 id="wifi-building-list">Buildings ({buildings.length})</h3>
          {buildings.length > 8 && <input type="search" aria-label="Search buildings" placeholder="Search by building name or code"
            value={search} onChange={event => setSearch(event.target.value)} />}
          <ul className="floor-wifi-list floor-wifi-buildings">
            {visibleBuildings.map(entry => {
              const count = new Set(radios.filter(radio => radio.building === entry.name).map(radio => radio.floor)).size;
              return <li key={entry.name}><button type="button" className="campus-entry"
                aria-pressed={view === 'floors' && activeBuilding === entry.name} disabled={busy}
                onClick={() => { setBuilding(entry.name); setFloor(null); setFloorNumber(''); setView('floors'); setPlacing(false); }}>
                <span>{entry.label}</span><small>{count ? `${count} ${count === 1 ? 'floor' : 'floors'} set up` : 'Needs router'}</small>
              </button></li>;
            })}
          </ul>
          {!visibleBuildings.length && search && <p className="field-help">No buildings match this search.</p>}
        </section>
      </aside>
      <div className="floor-wifi-settings">
        {!loading && !mapError && (view === 'floors' ? floorSettings : checkpointSettings)}
      </div>
    </div>}
  </section>;
}

function FloorRouter({ token, building, floor, spaces = [], usesReference, saved, checkpoint, radios, demoRadios, checkpoints, busy, onBusy, onSave, onReload }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const savedBssid = checkpoint?.checkpointWifi?.bssid ?? saved?.macAddress;
  const savedPosition = Number.isFinite(saved?.x) && Number.isFinite(saved?.y) &&
    Boolean(saved.positionMode === 'reference') === Boolean(usesReference) ? { x: saved.x, y: saved.y } : null;
  const fields = { bssid: savedBssid || '', position: savedPosition, room: '', minimumRssi: checkpoint?.checkpointWifi?.minimumRssi ?? -60, ...draft };
  const { bssid, position, room, minimumRssi } = fields;
  const change = update => { setDraft({ ...fields, ...update }); setMessage(''); setError(''); };
  const address = bssid.trim().toLowerCase().replaceAll('-', ':');
  const otherFloor = radios.find(radio => radio.id !== saved?.id && radio.macAddress === address);
  const demo = demoRadios.find(radio => radio.macAddress === address);
  const otherCheckpoint = checkpoints.find(point => point.id !== checkpoint?.id && point.checkpointWifi?.bssid === address);
  const source = otherFloor || demo || otherCheckpoint;
  const replacing = Boolean(savedBssid) && savedBssid !== address;
  const destination = checkpoint?.name || `Floor ${floor}`;
  const kind = checkpoint ? 'checkpoint' : 'floor';
  const operation = source ? 'Move router here' : replacing ? `Replace ${kind} router` : `Save ${kind} router`;
  const rooms = spaces.filter(node => node.type === 'room' && (usesReference || node.id.startsWith('ROOM-')));
  const bounds = getBounds(spaces);
  const canSave = address && (checkpoint || !rooms.length || position);

  async function update(remove) {
    if (busy) return;
    onBusy(true); setError(''); setMessage('');
    try {
      const target = { ...(checkpoint ? { checkpointId: checkpoint.id } : { building, floor }), expectedBssid: savedBssid ?? null };
      const settings = checkpoint ? { minimumRssi: Number(minimumRssi) } : position ?? { x: null, y: null };
      const result = await apiRequest('/nav/floor-wifi', token, { method: remove ? 'DELETE' : 'PUT',
        body: JSON.stringify(remove ? target : { ...target, ...settings, macAddress: bssid, ...(source && { moveFromId: source.id }) }),
      });
      setDraft(null);
      onSave(result);
      const action = remove ? 'removed from' : source ? 'moved to' : 'saved for';
      setMessage(`Router ${action} ${destination}.`);
    } catch (failure) {
      setError(failure.message);
      if (failure.status === 409 || failure.status === 404) await onReload();
    } finally { onBusy(false); }
  }

  return <form className="campus-form floor-wifi-form" onSubmit={event => { event.preventDefault(); if (canSave) update(false); }}>
    <label>{checkpoint ? 'Checkpoint router BSSID' : `Floor ${floor} router BSSID`}<input required value={bssid} placeholder="AA:BB:CC:DD:EE:FF"
      disabled={busy} maxLength={17} autoCapitalize="off" spellCheck={false} onChange={event => change({ bssid: event.target.value })} /></label>
    {checkpoint ? <>
      <p className="field-help">Use the router installed at this check-in location. A qualifying signal makes the point available for check-in during a drill.</p>
      <label>Minimum signal (dBm)<input type="number" min="-80" max="-30" step="1" required value={minimumRssi} disabled={busy}
        onChange={event => change({ minimumRssi: event.target.value })} /></label>
    </> : rooms.length ? <>
    <label>Router location<select aria-label="Pick a room for the router" value={room} disabled={busy} onChange={event => {
      const point = rooms.find(node => node.id === event.target.value);
      change({ room: event.target.value, ...(point && { position: { x: (point.xMin + point.xMax) / 2, y: (point.yMin + point.yMax) / 2 } }) });
    }}><option value="">Choose a room or click the floor plan</option>
      {rooms.map(node => <option value={node.id} key={node.id}>{node.name}</option>)}
    </select></label>
    <div className="assembly-preview"><BuildingScene nodes={spaces} floor={String(floor)} floors={[floor]}
      selected={room} onSelect={() => {}} onFloorChange={() => {}} showLabels showConnections={false}
      position={position && { ...position, floor }} interactive={false} startFlat placementLabel="Wi-Fi router"
      onPickPoint={busy ? undefined : (x, y) => {
        if (x < bounds.xMin || x > bounds.xMax || y < bounds.yMin || y > bounds.yMax) return;
        change({ room: '', position: { x, y } });
      }} /></div>
    {usesReference && <p className="field-help">This reference plan supports position display. Indoor guidance starts once a routing map is published and the router is placed on it.</p>}
    </> : <p className="field-help">This router will identify the building and floor. Place it on a published floor plan to show an indoor position and start guidance.</p>}
    {source && <div className="notice warning">This router is assigned to {otherCheckpoint?.name || `${source.building} · Floor ${source.floor}`}{demo ? ' for the two-router demo' : ''}. Moving it clears that assignment{replacing ? ` and replaces the router at ${destination}` : ''}.</div>}
    {!source && replacing && address && <p className="field-help">Saving replaces the router currently assigned to {destination}.</p>}
    {error && <div className="notice error" role="alert">{error}</div>}
    {message && <div className="notice success" role="status">{message}</div>}
    <footer>
      {savedBssid && <button type="button" className="button danger-outline" disabled={busy} onClick={() => {
        if (window.confirm(`Remove the router from ${destination}?`)) update(true);
      }}>Remove router</button>}
      <button className="button primary" disabled={busy || !canSave}>{busy ? 'Saving…' : operation}</button>
    </footer>
  </form>;
}
