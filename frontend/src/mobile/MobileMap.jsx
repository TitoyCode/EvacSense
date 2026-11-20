import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, MapPin, Navigation, RefreshCw, Radio, TriangleAlert } from 'lucide-react';
import BuildingScene from '../components/BuildingScene';
import CampusDirectory from '../components/CampusDirectory';
import { walkingDirections } from '../components/RouteGuide';
import { buildingNodes, getBuildings, normalizeNode, routeIsValid } from '../lib/mapGeometry';
import { buildGuidedRoute, buildWalkingNetwork } from '../lib/walkingPaths';
import '../index.css';
import './mobile-map.css';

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
  const instructionRef = useRef(null);
  useEffect(() => {
    window.receiveMap = setData; window.MapBridge?.ready();
    return () => { delete window.receiveMap; };
  }, []);
  const nodes = useMemo(() => data.nodes.map(normalizeNode), [data.nodes]);
  const origin = nodes.find(n => n.id === data.location?.roomId);
  const tracking = data.locationState === 'tracking' && origin?.valid && [data.location.x, data.location.y].every(v => typeof v === 'number' && Number.isFinite(v));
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
  const sceneNodes = route ? nodes.filter(n => scoped.some(s => s.id === n.id) || route.path.some(p => p.id === n.id)) : scoped;
  const enable = ['permission_required', 'location_off', 'wifi_off'].includes(data.locationState);
  const destination = route?.path[route.path.length - 1];
  const arrived = route?.path.length === 1 && origin?.type === 'assembly';
  const directory = data.campusDirectory ?? (data.citDirectory ? undefined : null);
  if (directory !== null && browseCampus) return <main className="mobile-map">
    <button className="button compact campus-back" onClick={() => setBrowseCampus(false)}>Back to guidance</button>
    <CampusDirectory directory={directory} nodes={nodes} selected={campusSelection} onSelect={setCampusSelection} loadPlan={loadCampusPlan} />
  </main>;
  return <main className="mobile-map">
    <div className="mobile-map-heading"><div><span className="eyebrow">BUILDING NAVIGATION</span><h1>Automatic guidance</h1></div><button className="icon-button" aria-label="Refresh map and location" onClick={() => window.MapBridge?.refresh()} disabled={data.loading}><RefreshCw size={18} /></button></div>
    {directory !== null && <button className="button compact" onClick={() => { setBrowseCampus(true); window.scrollTo(0, 0); }}><MapPin size={16} />Browse campus map</button>}
    <section className={`mobile-location-card ${tracking ? 'tracking' : ''}`} aria-label="Automatic indoor location" aria-live="polite"><LocateFixed size={20} /><div><span className="eyebrow">{tracking ? 'DETECTED LOCATION' : 'AUTOMATIC LOCATION'}</span><h2>{tracking ? origin.name : data.locationState === 'locating' ? 'Finding your location…' : 'Waiting for your location'}</h2><p>{tracking ? `Floor ${position.floor} · ${position.building}` : data.locationMessage || 'Keep Wi-Fi and location enabled. Your room will be detected automatically.'}</p>{tracking && <small>{position.method === 'wifi-room-demo' ? 'Two-router demo · Estimated room center' : 'Wi-Fi estimate · Updates as your position is detected'}</small>}{enable && <button className="button compact" onClick={() => window.MapBridge?.enableLocation()}>Enable {data.locationState === 'wifi_off' ? 'Wi-Fi' : 'location'}</button>}</div></section>
    {data.error && <div className="notice error" role="alert">{data.error}</div>}
    <div ref={instructionRef}>
      {route && !guidance.issues.length && <section className="mobile-live-instruction" aria-live="polite"><Navigation size={20} /><div><span className="eyebrow">{arrived ? 'ASSEMBLY AREA REACHED' : `NEXT · FLOOR ${directions[0].floor}`}</span><p>{directions[0].text}</p></div></section>}
      {route && guidance.issues.length > 0 && <div className="notice warning" role="alert"><TriangleAlert size={18} />{guidance.issues[0]} Ask your coordinator to review the plan.</div>}
    </div>
    <div className="mobile-floors" aria-label="Building levels"><button className={activeFloor === 'all' ? 'active' : ''} onClick={() => onFloor('all')}>Overview</button>{floors.map(f => <button className={Number(activeFloor) === f ? 'active' : ''} key={f} onClick={() => onFloor(String(f))}>Floor {f}</button>)}</div>
    {!following && <button className="text-button mobile-follow" onClick={() => setFollowing(true)}><LocateFixed size={14} />Follow my location</button>}
    <section className="mobile-scene">{sceneNodes.some(n => n.valid) ? <BuildingScene nodes={sceneNodes} network={network} guidance={route ? guidance : null} position={position} floor={activeFloor} floors={floors} selected={position?.roomId || ''} onSelect={() => {}} onFloorChange={onFloor} showLabels showConnections interactive={false} /> : <div className="mobile-map-empty"><Navigation size={30} /><h3>{data.loading ? 'Loading building plan…' : 'No building plan available'}</h3><p>{data.loading ? 'Retrieving saved rooms and pathways.' : 'Check the connection or ask your coordinator to save a building plan.'}</p></div>}</section>
    <div className="mobile-legend"><span><i className="legend-position" />You</span><span><i className="legend-room" />Rooms</span><span><i className="legend-stairs" />Stairs</span><span><i className="legend-assembly" />Assembly</span><span><i className="legend-route" />Route</span></div>
    {route && <section className="mobile-route-card"><span className="eyebrow">{arrived ? 'COMPLETE YOUR CHECK-IN' : 'DESTINATION'}</span><h2>{destination.name}</h2><p className="mobile-location-note">{[...new Set(route.path.map(n => `F${n.floor}`))].join(' → ')} · Route updates automatically</p>{guidance.doors.some(d => d.estimated) && <p className="mobile-location-note">Doorways are estimated from saved room boundaries. Follow posted signs and marshal instructions.</p>}</section>}
    {!tracking && <p className="mobile-map-help"><Radio size={14} />Your route starts automatically when an indoor position is available. Guidance pauses when the signal is lost.</p>}
  </main>;
}
