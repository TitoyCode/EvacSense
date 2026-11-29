import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, DoorOpen, Layers, MapPin, Navigation, Pencil, Plus, RefreshCw, Route, Search, ShieldCheck, TriangleAlert } from 'lucide-react';
import BuildingScene from './BuildingScene';
import BuildingSetup from './BuildingSetup';
import FloorPlanViewer from './FloorPlanViewer';
import CampusDirectory from './CampusDirectory';
import MapEditor from './MapEditor';
import RouteGuide, { walkingDirections } from './RouteGuide';
import { apiRequest } from '../lib/api';
import { campusCheckpoints } from '../lib/citCampus';
import { buildingNodes, getBuildings, normalizeNode, routeIsValid } from '../lib/mapGeometry';
import { readPlanAsset } from '../lib/planAssets';
import { buildGuidedRoute, buildWalkingNetwork } from '../lib/walkingPaths';

export default function BuildingMap({ token, rawNodes, edges, loading, error, onRefresh, canManage, canBlock = canManage, campusDirectory = false, occupancy = [], canEditCheckpoints = false }) {
  const nodes = useMemo(() => rawNodes.map(normalizeNode), [rawNodes]);
  const buildings = useMemo(() => getBuildings(nodes), [nodes]);
  const walkingNetwork = useMemo(() => buildWalkingNetwork(nodes, edges), [nodes, edges]);
  const [building, setBuilding] = useState('');
  const [floor, setFloor] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [labels, setLabels] = useState(true);
  const [connections, setConnections] = useState(true);
  const [editor, setEditor] = useState('');
  const [setup, setSetup] = useState(null);
  const [showModel, setShowModel] = useState(false);
  const [campusSelection, setCampusSelection] = useState('');
  const [plan, setPlan] = useState(null);
  const [routeOrigin, setRouteOrigin] = useState('');
  const [routeAttempt, setRouteAttempt] = useState(0);
  const [route, setRoute] = useState(null);
  const [routeError, setRouteError] = useState('');
  const [routing, setRouting] = useState(false);
  const [mutationError, setMutationError] = useState('');
  const [pendingEdge, setPendingEdge] = useState(null);
  const [guideStep, setGuideStep] = useState(null);
  const sceneRef = useRef(null);
  const requestId = useRef(0);
  const currentGraph = useRef({ nodes, edges });
  useEffect(() => { currentGraph.current = { nodes, edges }; }, [nodes, edges]);
  const routeMap = useMemo(() => JSON.stringify([
    nodes.map(({ id, name, building, floor, xMin, xMax, yMin, yMax, doorX, doorY, assignedBuildings, campusBuildings, campusPosition }) =>
      [id, name, building, floor, xMin, xMax, yMin, yMax, doorX, doorY, assignedBuildings, campusBuildings, campusPosition]),
    edges.map(({ id, fromNodeId, toNodeId, isBlocked, weight }) => [id, fromNodeId, toNodeId, isBlocked, weight]),
  ]), [nodes, edges]);
  const activeBuilding = buildings.includes(building) ? building : buildings[0] || '';
  const scoped = useMemo(() => buildingNodes(nodes, edges, activeBuilding), [nodes, edges, activeBuilding]);
  const floors = useMemo(() => [...new Set(scoped.filter(n => n.type !== 'assembly').map(n => n.floor).filter(Number.isInteger))].sort((a, b) => a - b), [scoped]);
  const activeFloor = floor === 'all' || floors.includes(Number(floor)) ? floor : 'all';
  const selectedNode = scoped.find(n => n.id === selected);
  const visibleOnFloor = node => !campusDirectory || node.type !== 'assembly';
  const available = scoped.filter(n => visibleOnFloor(n) && (activeFloor === 'all' || n.floor === Number(activeFloor)) && `${n.name} ${n.id}`.toLowerCase().includes(search.toLowerCase()));
  const exits = scoped.filter(n => n.type === 'assembly');
  const points = campusDirectory ? campusCheckpoints(nodes) : exits;
  const ids = new Set(scoped.map(n => n.id));
  const scopedEdges = edges.filter(e => ids.has(e.fromNodeId) && ids.has(e.toNodeId));
  const blocked = scopedEdges.filter(e => e.isBlocked);
  const selectedEdges = selectedNode ? scopedEdges.filter(e => e.fromNodeId === selected || e.toNodeId === selected) : blocked;
  const validRoute = routeOrigin && !error && !routing && pendingEdge === null && route?.path?.[0]?.id === routeOrigin
    && routeIsValid(route, nodes, edges) ? route : null;
  const guidance = useMemo(() => buildGuidedRoute(validRoute, walkingNetwork), [validRoute, walkingNetwork]);
  const directions = useMemo(() => validRoute ? walkingDirections(validRoute, nodes) : [], [validRoute, nodes]);
  useEffect(() => { setGuideStep(null); }, [validRoute]);
  useEffect(() => { if (guideStep !== null) sceneRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [guideStep]);
  const invalidCount = scoped.filter(n => !n.valid).length;
  const roomOccupancy = occupancy.find(r => r.roomId === selected);
  const sceneNodes = (validRoute ? nodes.filter(n => ids.has(n.id) || validRoute.path.some(p => p.id === n.id)) : scoped).filter(visibleOnFloor);

  useEffect(() => {
    const id = ++requestId.current;
    let cancelled = false;
    setRoute(null); setRouteError('');
    if (!routeOrigin) { setRouting(false); return; }
    setRouting(true);
    const controller = new AbortController();
    apiRequest(`/nav/route?origin=${encodeURIComponent(routeOrigin)}`, token, { signal: controller.signal }).then(data => {
      if (cancelled || id !== requestId.current) return;
      const graph = currentGraph.current;
      if (!routeIsValid(data.route, graph.nodes, graph.edges)) throw new Error('The returned route does not match the current map. Refresh and try again.');
      setRoute(data.route);
    }).catch(err => { if (!cancelled && id === requestId.current) setRouteError(err.message); }).finally(() => { if (!cancelled && id === requestId.current) setRouting(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [routeOrigin, routeAttempt, token, routeMap]);

  const select = id => {
    if (!id) return;
    const node = nodes.find(n => n.id === id);
    if (node && !ids.has(id) && node.type !== 'assembly') { setBuilding(node.building); setFloor('all'); }
    setSelected(id); setRouteOrigin('');
  };
  const changeBuilding = value => { setBuilding(value); setFloor('all'); setSelected(''); setRouteOrigin(''); setSearch(''); };
  const loadReference = useCallback((name, level) => {
    const query = new URLSearchParams({ building: name, floor: level, reference: 'true' });
    return apiRequest(`/nav/floor-plan?${query}`, token).then(async plan =>
      plan.assetId ? { image: await readPlanAsset(token, plan) } : plan);
  }, [token]);
  const openModel = (name, roomId) => {
    changeBuilding(name);
    const room = nodes.find(node => node.id === roomId && node.building === name);
    if (room) { setSelected(room.id); setFloor(String(room.floor)); }
    setShowModel(true);
  };
  const setupSaved = async name => {
    await onRefresh();
    changeBuilding(name);
    setSetup(null);
  };
  const focusDirection = index => {
    setGuideStep(index);
    setFloor(index === null ? 'all' : String(directions[index].floor));
  };
  const openCheckpoint = id => {
    setCampusSelection(id);
    setShowModel(false);
  };
  const toggleBlock = async edge => {
    setPendingEdge(edge.id); setMutationError('');
    try { await apiRequest('/nav/block', token, { method: 'POST', body: JSON.stringify({ edgeId: edge.id, isBlocked: !edge.isBlocked }) }); await onRefresh(); }
    catch (err) { setMutationError(err.message); } finally { setPendingEdge(null); }
  };
  const saveCheckpoint = async ({ id, name, x, y, buildings, guides, bssid, minimumRssi }) => {
    const endpoint = id ? `/nav/assembly/${encodeURIComponent(id)}` : '/nav/assembly';
    const result = await apiRequest(endpoint, token, { method: id ? 'PUT' : 'POST',
      body: JSON.stringify({ name, campusPosition: { x: Number(x), y: Number(y) }, campusBuildings: buildings, campusGuides: guides,
        checkpointWifi: bssid.trim() ? { bssid, minimumRssi: Number(minimumRssi) } : null }) });
    await onRefresh();
    return result.node;
  };
  const deleteCheckpoint = async id => {
    await apiRequest(`/nav/assembly/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
    await onRefresh();
  };

  if (campusDirectory && !showModel) return <>
    {error && <div className="notice error" role="alert"><span>{error}</span><button onClick={onRefresh}>Retry map data</button></div>}
    {routeOrigin && <button type="button" className="text-button campus-back" onClick={() => setShowModel(true)}>Back to indoor route</button>}
    <CampusDirectory directory={campusDirectory === true ? undefined : campusDirectory}
      nodes={nodes} selected={campusSelection} onSelect={setCampusSelection} loadPlan={loadReference}
      onOpenModel={openModel} onAddBuilding={canManage ? setSetup : undefined}
      onSaveCheckpoint={canEditCheckpoints ? saveCheckpoint : undefined}
      onDeleteCheckpoint={canEditCheckpoints ? deleteCheckpoint : undefined}
      guideBuilding={validRoute?.campusHandoff?.checkpointId === campusSelection ? validRoute.path[0].building : undefined} />
    {setup !== null && <BuildingSetup token={token} initialBuilding={setup} onClose={() => setSetup(null)} onSaved={setupSaved} />}
  </>;

  return <>
    {campusDirectory && <button className="text-button campus-back" onClick={() => { setRouteOrigin(''); setShowModel(false); }}>Back to campus map</button>}
    <section className="map-workspace panel">
      <div className="map-toolbar">
        <div className="building-picker"><Building2 size={19} /><label className="sr-only" htmlFor="building">Building</label><select id="building" value={activeBuilding} onChange={e => changeBuilding(e.target.value)} disabled={!buildings.length}><option value="" disabled>Select building</option>{buildings.map(b => <option key={b}>{b}</option>)}</select></div>
        <div className="map-toolbar-actions"><span className="muted small">{floors.length} floors <span className="separator">/</span> {scoped.filter(n => n.type === 'room').length} rooms</span><button className="icon-button" onClick={onRefresh} disabled={loading} title="Refresh building map" aria-label="Refresh building map"><RefreshCw size={16} className={loading ? 'spin' : ''} /></button>{canManage && <><button className="button compact primary" onClick={() => setSetup('')}><Plus size={15} />Set up building</button><button className="button compact" onClick={() => setEditor('space')}>Edit map</button></>}</div>
      </div>
      {error && <div className="notice error" role="alert"><TriangleAlert size={17} /><span>{error} {rawNodes.length > 0 && 'Showing the last loaded map.'}</span><button onClick={onRefresh}>Retry</button></div>}
      {invalidCount > 0 && <div className="notice warning">{invalidCount} spaces have missing or invalid geometry. Correct their boundaries in the map editor.</div>}
      <div className="map-layout">
        <aside className="map-directory">
          <div className="directory-heading"><span className="eyebrow">BUILDING LEVELS</span><Layers size={14} /></div>
          <div className="floor-list"><button className={activeFloor === 'all' ? 'active' : ''} onClick={() => setFloor('all')}><Layers size={15} /><span>All floors</span><small>{floors.length}</small></button>{[...floors].reverse().map(f => <button key={f} className={Number(activeFloor) === f ? 'active' : ''} onClick={() => setFloor(String(f))}><span className="floor-number">{String(f).padStart(2, '0')}</span><span>Floor {f}</span></button>)}</div>
          <div className="directory-heading room-heading"><span className="eyebrow">SPACES</span><span className="small muted">{available.length}</span></div>
          <label className="search-field"><Search size={14} /><input aria-label="Search spaces" placeholder="Find a room…" value={search} onChange={e => setSearch(e.target.value)} /></label>
          <div className="room-list">{available.map(n => <button key={n.id} className={selected === n.id ? 'active' : ''} onClick={() => select(n.id)}><span className={`space-dot ${n.type}`} /><span><strong>{n.name}</strong><small>{n.id} · F{n.floor}</small></span></button>)}{!available.length && <p className="directory-empty">{loading ? 'Loading spaces…' : 'No spaces found.'}</p>}</div>
          <div className="directory-footer"><ShieldCheck size={15} /><span>Plan. Navigate. Account.</span></div>
        </aside>
        <div className="map-center" ref={sceneRef}>
          {sceneNodes.some(n => n.valid) ? <BuildingScene nodes={sceneNodes} network={walkingNetwork} guidance={validRoute ? guidance : null} floor={activeFloor} floors={floors} onFloorChange={setFloor} selected={selected} onSelect={select} showLabels={labels} showConnections={connections} campusHandoff={Boolean(validRoute?.campusHandoff)} /> : <div className="map-empty"><Building2 size={42} strokeWidth={1} /><h3>{loading ? 'Loading building map' : 'Your building map starts here'}</h3><p>{loading ? 'Retrieving saved spaces and connections…' : 'Add spaces with floor-plan coordinates, then connect the rooms, stairs, and assembly areas.'}</p>{canManage && !loading && <button className="button primary" onClick={() => setEditor('space')}><Plus size={16} />Add first space</button>}</div>}
          {validRoute && !guidance.issues.length && guideStep !== null && directions[guideStep] && <div className="map-guidance-bar" aria-live="polite"><div><span className="eyebrow">FLOOR {directions[guideStep].floor} · DIRECTION {guideStep + 1} / {directions.length}</span><p>{directions[guideStep].text}</p></div><div><button className="button compact" disabled={guideStep === 0} onClick={() => focusDirection(guideStep - 1)}>Back</button><button className="button compact primary" onClick={() => focusDirection(guideStep < directions.length - 1 ? guideStep + 1 : null)}>{guideStep < directions.length - 1 ? 'Next direction' : 'Complete'}</button></div></div>}
          <div className="map-legend"><span><i className="legend-room" />Room</span><span><i className="legend-stairs" />Stairway</span>{!campusDirectory && <span><i className="legend-assembly" />Assembly area</span>}<span><i className="legend-blocked" />Blocked link</span><div className="legend-options"><label><input type="checkbox" checked={labels} onChange={e => setLabels(e.target.checked)} />Labels</label><label><input type="checkbox" checked={connections} onChange={e => setConnections(e.target.checked)} />Walkways</label></div></div>
        </div>
        <aside className="map-inspector">
          <div className="inspector-heading"><span className="eyebrow">ROUTE PLANNER</span><Route size={15} /></div>
          {selectedNode ? <>
            <div className="selected-space"><div className={`space-icon ${selectedNode.type}`}><MapPin size={20} /></div><div><span className="small muted">Selected space</span><h3>{selectedNode.name}</h3><span className="space-meta">Floor {selectedNode.floor} · {selectedNode.id}</span></div></div>
            {roomOccupancy && <div className="occupancy-inline"><span>Recorded occupants</span><strong>{roomOccupancy.totalHeadcount ?? '—'}</strong></div>}
            {selectedNode.type !== 'assembly' && <button className="text-button" onClick={() => setPlan({ building: selectedNode.building, floor: selectedNode.floor })}>View reference floor plan</button>}
            {selectedNode.type !== 'assembly' && <>
              <button type="button" className="button primary route-button" disabled={routing || loading || Boolean(error) || pendingEdge !== null || !selectedNode.valid || !exits.length} onClick={() => { setFloor('all'); setRouteOrigin(selected); setRouteAttempt(a => a + 1); }}>{routing ? 'Finding route…' : 'Find evacuation route'}</button>
              {!exits.length && <p className="field-help">Connect an assembly destination to enable routing.</p>}
            </>}
            {routeError && <div className="notice error" role="alert">{routeError}</div>}
            {validRoute && <RouteGuide route={validRoute} nodes={nodes} guidance={guidance} guideStep={guideStep} onGuideStep={focusDirection} onFloorChange={setFloor}
              onClear={() => setRouteOrigin('')} onOpenCheckpoint={campusDirectory ? openCheckpoint : undefined} />}
            {canManage && <button className="text-button edit-space" onClick={() => setEditor('space')}><Pencil size={13} />Edit this space</button>}
          </> : <div className="route-placeholder"><div><Navigation size={24} strokeWidth={1.5} /></div><h3>Plan an evacuation route</h3><p>Select a starting room to inspect its exit path and floor-by-floor directions.</p><span><MapPin size={13} />Choose a space on the map</span></div>}
          <div className="inspector-section"><div className="directory-heading"><span className="eyebrow">{campusDirectory ? 'CAMPUS CHECKPOINTS' : 'ASSEMBLY AREAS'}</span><DoorOpen size={14} /></div>
            {points.map(n => <button className="assembly-item" key={n.id} onClick={() => { if (campusDirectory) openCheckpoint(n.id); else { setFloor('all'); select(n.id); } }}>
              <span className="assembly-mark"><MapPin size={15} /></span><span><strong>{n.name}</strong><small>{campusDirectory ? 'View on campus map' : 'Configured destination'}</small></span>
            </button>)}
            {!points.length && <p className="field-help">{campusDirectory ? 'No checkpoints placed on the campus map.' : 'No connected assembly areas.'}</p>}
          </div>
          <div className="inspector-section"><div className="directory-heading"><span className="eyebrow">{selectedNode ? 'CONNECTED PATHWAYS' : 'BLOCKED PATHWAYS'}</span><span className={`pill ${blocked.length ? 'amber' : ''}`}>{selectedNode ? selectedEdges.length : blocked.length}</span></div>
            {mutationError && <div className="notice error" role="alert">{mutationError}</div>}
            <div className="pathway-list">{selectedEdges.map(e => <div className="pathway" key={e.id}><div><span className={`space-dot ${e.isBlocked ? 'blocked' : 'clear'}`} /><span>{nodes.find(n => n.id === (e.fromNodeId === selected ? e.toNodeId : e.fromNodeId))?.name || e.fromNodeId}<small>{e.isBlocked ? 'Blocked' : walkingNetwork.links.find(link => link.id === e.id)?.issue ? 'Geometry review needed' : 'Available'} · Cost {e.weight}</small></span></div>{canBlock && <button className={`text-button ${e.isBlocked ? 'green-text' : 'danger-text'}`} disabled={pendingEdge !== null} onClick={() => toggleBlock(e)}>{pendingEdge === e.id ? 'Saving…' : e.isBlocked ? 'Reopen' : 'Block'}</button>}</div>)}</div>
            {!selectedEdges.length && <p className="field-help">{selectedNode ? 'No connections. Add a pathway in the map editor.' : 'No blocked connections recorded.'}</p>}
            {canManage && selectedNode && <button className="text-button" onClick={() => setEditor('edge')}><Plus size={13} />Add pathway</button>}
          </div>
        </aside>
      </div>
      <div className="map-footnote"><span><span className="status-dot" />{loading ? 'Refreshing map…' : 'Rendered from saved building data'}</span><span>Walkways follow saved room boundaries · Confirm doorway positions against the building plan.</span></div>
    </section>
    {editor && <MapEditor token={token} nodes={nodes.filter(node => !node.checkpointOnly)} edges={edges} building={activeBuilding} selectedNode={selectedNode} initialMode={editor} onClose={() => setEditor('')} onSaved={onRefresh} />}
    {setup !== null && <BuildingSetup token={token} initialBuilding={setup} onClose={() => setSetup(null)} onSaved={setupSaved} />}
    {plan && <FloorPlanViewer token={token} plan={plan} onClose={() => setPlan(null)} />}
  </>;
}
