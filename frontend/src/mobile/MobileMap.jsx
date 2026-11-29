import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, MapPin, Navigation, RefreshCw, Radio, TriangleAlert } from 'lucide-react';
import BuildingScene from '../components/BuildingScene';
import CampusDirectory from '../components/CampusDirectory';
import { walkingDirections } from '../components/RouteGuide';
import { campusRoads, citReferenceDirectory, routeCampusCheckpoint } from '../lib/citCampus';
import { buildingNodes, getBuildings, normalizeNode, routeIsValid } from '../lib/mapGeometry';
import { buildGuidedRoute, buildWalkingNetwork } from '../lib/walkingPaths';
import '../index.css';
import './mobile-map.css';

const locationNotes = {
  'wifi-room-demo': 'Two-router demo · Estimated room center',
  'wifi-floor-anchor': 'Closest mapped room · Estimated from the strongest campus Wi-Fi signal',
  'wifi-connected-floor': 'Closest mapped room · Estimated from your connected campus router',
};

async function loadCampusPlan(building, floor) {
  const query = new URLSearchParams({ building, floor });
  const response = await fetch(`plan?${query}`);
  const result = await response.json();
  if (!response.ok || result.status !== 'success') throw new Error('Could not load the floor plan. Check your campus connection.');
  return result;
}

// Location, authentication, and network requests belong to the native shell.
export default function MobileMap() {
  const [data, setData] = useState({ nodes: [], edges: [], loading: true, locationState: 'locating' });
  const [floor, setFloor] = useState('all');
  const [following, setFollowing] = useState(true);
  const [browseCampus, setBrowseCampus] = useState(false);
  const [campusSelection, setCampusSelection] = useState('');
  const [campusGuideBuilding, setCampusGuideBuilding] = useState('');
  const instructionRef = useRef(null);
  useEffect(() => {
    window.receiveMap = setData; window.MapBridge?.ready();
    return () => { delete window.receiveMap; };
  }, []);
  const nodes = useMemo(() => data.nodes.map(normalizeNode), [data.nodes]);
  const directory = data.campusDirectory ?? (data.citDirectory ? citReferenceDirectory : null);
  const origin = nodes.find(n => n.id === data.location?.roomId);
  const tracking = data.locationState === 'tracking' && origin?.valid && [data.location.x, data.location.y].every(v => typeof v === 'number' && Number.isFinite(v));
  const floorEstimate = data.locationState === 'tracking' && data.location?.method === 'wifi-building-floor' ? data.location : null;
  const detected = tracking ? data.location : floorEstimate;
  const position = tracking ? data.location : null;
  const building = position?.building || getBuildings(nodes)[0];
  const scoped = buildingNodes(nodes, data.edges, building);
  const floors = [...new Set(scoped.filter(n => n.type !== 'assembly').map(n => n.floor))].sort((a, b) => a - b);
  const network = useMemo(() => buildWalkingNetwork(nodes, data.edges), [nodes, data.edges]);
  const route = tracking && !data.error && data.route?.path?.[0]?.id === origin.id && routeIsValid(data.route, nodes, data.edges) ? data.route : null;
  const guidance = useMemo(() => buildGuidedRoute(route, network, position), [route, network, position]);
  const directions = route ? walkingDirections(route, nodes) : [];
  const signature = route?.path.map(n => n.id).join('|') || '';
  const originFloor = position?.floor;
  useEffect(() => { if (following && originFloor !== undefined) setFloor(String(originFloor)); }, [originFloor, following]);
  useEffect(() => { if (signature) instructionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); }, [signature]);
  const onFloor = value => { setFollowing(false); setFloor(value); };
  const activeFloor = floors.includes(Number(floor)) ? floor : 'all';
  const sceneNodes = (route ? nodes.filter(n => scoped.some(s => s.id === n.id) || route.path.some(p => p.id === n.id)) : scoped)
    .filter(node => !data.campusDirectory || node.type !== 'assembly');
  const enable = ['permission_required', 'location_off', 'wifi_off'].includes(data.locationState);
  const destination = route?.path[route.path.length - 1];
  const checkpoint = routeCampusCheckpoint(route, nodes);
  const arrival = data.checkpointArrival;
  const arrivalId = arrival?.id;
  const arrived = !route?.campusHandoff && route?.path.length === 1 && origin?.type === 'assembly';
  const atExitApproach = route?.campusHandoff && route.path.length === 1;
  const approximateBuilding = floorEstimate && directory?.buildings?.find(entry => entry.name === floorEstimate.building ||
    directory.references?.[entry.id]?.aliases?.includes(floorEstimate.building));
  const referenceSpaces = floorEstimate?.positionMode === 'reference' && approximateBuilding
    ? directory.references?.[approximateBuilding.id]?.nodes?.filter(node => node.floor === floorEstimate.floor) : null;
  const campusEstimate = approximateBuilding && !referenceSpaces?.length;
  const visibleNodes = floorEstimate ? (referenceSpaces?.length ? referenceSpaces : campusEstimate ? directory.buildings : []) : sceneNodes;
  const visibleFloor = campusEstimate ? '1' : floorEstimate ? String(floorEstimate.floor) : activeFloor;
  const mapPosition = campusEstimate ? {
    floor: 1, x: (approximateBuilding.xMin + approximateBuilding.xMax) / 2,
    y: (approximateBuilding.yMin + approximateBuilding.yMax) / 2,
  } : detected;
  useEffect(() => {
    if (arrivalId) {
      setCampusSelection(arrivalId);
      setBrowseCampus(true);
    }
  }, [arrivalId]);
  function openCampus(id = '') {
    setCampusSelection(id);
    setCampusGuideBuilding(checkpoint?.id === id ? route.path[0].building : '');
    setBrowseCampus(true);
    window.scrollTo(0, 0);
  }
  if (directory !== null && browseCampus) return <main className="mobile-map">
    <button className="button compact campus-back" onClick={() => setBrowseCampus(false)}>Back to guidance</button>
    <CampusDirectory directory={directory} nodes={nodes} selected={campusSelection} onSelect={setCampusSelection} loadPlan={loadCampusPlan}
      guideBuilding={campusGuideBuilding} arrival={arrival} onCheckIn={() => window.MapBridge?.checkIn?.()} />
  </main>;
  return <main className="mobile-map">
    <div className="mobile-map-heading"><div><span className="eyebrow">BUILDING NAVIGATION</span><h1>Automatic guidance</h1></div><button className="icon-button" aria-label="Refresh map and location" onClick={() => window.MapBridge?.refresh()} disabled={data.loading}><RefreshCw size={18} /></button></div>
    {directory !== null && <button type="button" className="button compact" onClick={() => openCampus(checkpoint?.id)}>
      <MapPin size={16} />{checkpoint ? 'Show checkpoint on campus map' : 'Browse campus map'}
    </button>}
    <section className={`mobile-location-card ${detected ? 'tracking' : ''}`} aria-label="Automatic indoor location" aria-live="polite"><LocateFixed size={20} /><div><span className="eyebrow">{detected ? 'DETECTED LOCATION' : 'AUTOMATIC LOCATION'}</span><h2>{detected ? detected.name : data.locationState === 'locating' ? 'Finding your location…' : 'Waiting for your location'}</h2><p>{detected ? (floorEstimate ? `Floor ${detected.floor}` : `Floor ${detected.floor} · ${detected.building}`) : data.locationMessage || 'Keep Wi-Fi and location enabled. Your room will be detected automatically.'}</p>{detected && <small>{floorEstimate ? 'Wi-Fi estimates this floor. Follow posted signs and campus staff until an indoor route is available.' : locationNotes[position.method] ?? 'Wi-Fi estimate · Updates as your position is detected'}</small>}{enable && <button className="button compact" onClick={() => window.MapBridge?.enableLocation()}>Enable {data.locationState === 'wifi_off' ? 'Wi-Fi' : 'location'}</button>}</div></section>
    {data.error && <div className="notice error" role="alert">{data.error}</div>}
    <div ref={instructionRef}>
      {route && !guidance.issues.length && <section className="mobile-live-instruction" aria-live="polite"><Navigation size={20} /><div><span className="eyebrow">{arrived ? 'ASSEMBLY AREA REACHED' : atExitApproach ? 'EXIT APPROACH' : `NEXT · FLOOR ${directions[0].floor}`}</span><p>{directions[0].text}</p></div></section>}
      {route && guidance.issues.length > 0 && <div className="notice warning" role="alert"><TriangleAlert size={18} />{guidance.issues[0]} Ask your coordinator to review the plan.</div>}
    </div>
    {!floorEstimate && <div className="mobile-floors" aria-label="Building levels"><button className={activeFloor === 'all' ? 'active' : ''} onClick={() => onFloor('all')}>Overview</button>{floors.map(f => <button className={Number(activeFloor) === f ? 'active' : ''} key={f} onClick={() => onFloor(String(f))}>Floor {f}</button>)}</div>}
    {!floorEstimate && !following && <button className="text-button mobile-follow" onClick={() => setFollowing(true)}><LocateFixed size={14} />Follow my location</button>}
    <section className="mobile-scene">{visibleNodes.some(n => n.valid) ? <BuildingScene
      key={floorEstimate ? `estimated-${floorEstimate.building}-${visibleFloor}` : 'indoor'}
      nodes={visibleNodes} network={floorEstimate ? undefined : network} guidance={route ? guidance : null}
      position={mapPosition} floor={visibleFloor} floors={floorEstimate ? [Number(visibleFloor)] : floors}
      selected={campusEstimate ? approximateBuilding.id : position?.roomId || ''} onSelect={() => {}} onFloorChange={onFloor}
      campus={Boolean(campusEstimate)} roads={campusEstimate ? campusRoads(directory) : []}
      showLabels showConnections interactive={false} campusHandoff={Boolean(route?.campusHandoff)} />
      : <div className="mobile-map-empty"><Navigation size={30} /><h3>{data.loading ? 'Loading building plan…' : 'No building plan available'}</h3><p>{data.loading ? 'Retrieving saved rooms and pathways.' : 'Check the connection or ask your coordinator to save a building plan.'}</p></div>}</section>
    <div className="mobile-legend"><span><i className="legend-position" />You</span><span><i className="legend-room" />Rooms</span><span><i className="legend-stairs" />Stairs</span>{!data.campusDirectory && <span><i className="legend-assembly" />Assembly</span>}<span><i className="legend-route" />Route</span></div>
    {route && <section className="mobile-route-card"><span className="eyebrow">{arrived ? 'COMPLETE YOUR CHECK-IN' : route.campusHandoff ? 'CAMPUS DESTINATION' : 'DESTINATION'}</span>
      <h2>{checkpoint?.name || (route.campusHandoff ? 'Campus checkpoint pending placement' : destination.name)}</h2>
      <p className="mobile-location-note">{[...new Set(route.path.map(n => `F${n.floor}`))].join(' → ')} · Route updates automatically</p>
      {!guidance.issues.length && <details className="mobile-route-directions">
        <summary>Show all directions</summary>
        <ol>{directions.map((step, index) => <li key={index}><strong>Floor {step.floor}</strong> {step.text}</li>)}</ol>
      </details>}
      {guidance.doors.some(d => d.estimated) && <p className="mobile-location-note">Doorways are estimated from saved room boundaries. Follow posted signs and marshal instructions.</p>}
    </section>}
    {!detected && <p className="mobile-map-help"><Radio size={14} />Your route starts automatically when an indoor position is available. Guidance pauses when the signal is lost.</p>}
  </main>;
}
