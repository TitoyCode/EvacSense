import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Crosshair, Layers, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';
import { getBounds, projectPoint } from '../lib/mapGeometry';
import WalkingLayer from './WalkingLayer';

const PALETTE = {
  room: { fill: 'var(--map-room)', wall: 'var(--map-wall)', stroke: 'var(--map-outline)' },
  corridor: { fill: 'var(--map-corridor)', wall: 'var(--map-corridor-wall)', stroke: 'var(--map-corridor-outline)' },
  stairs: { fill: 'var(--map-stairs)', wall: 'var(--map-stair-wall)', stroke: 'var(--map-stair-outline)' },
  assembly: { fill: 'var(--map-assembly)', wall: 'var(--map-assembly-wall)', stroke: 'var(--map-assembly-outline)' },
};

export default function BuildingScene({ nodes, network, guidance, floor, floors, selected, onSelect, onFloorChange, showLabels, showConnections, position, interactive = true, campus = false, reference = false, floorVoids, onPickPoint, roads = [], checkpoints = [], onSelectCheckpoint, campusHandoff, campusGuide = [], tracingGuide = false, occupiedCheckpointId, startFlat = false, placementLabel }) {
  const [yaw, setYaw] = useState(-0.48);
  const [elevation, setElevation] = useState(0.68);
  const [zoom, setZoom] = useState(1);
  const [flat, setFlat] = useState(startFlat);
  const [exploded, setExploded] = useState(true);
  const sceneRef = useRef(null);
  const [viewport, setViewport] = useState({ width: 900, height: 570 });
  const pointer = useRef(null);
  const dragged = useRef(false);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !sceneRef.current) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width), height = Math.round(entry.contentRect.height);
      if (width > 0 && height > 0) setViewport(previous => previous.width === width && previous.height === height ? previous : { width, height });
    });
    observer.observe(sceneRef.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (floor === 'all') setFlat(false); }, [floor]);
  const visible = useMemo(() => nodes.filter(n => n.valid && (floor === 'all' || n.floor === Number(floor))), [nodes, floor]);
  const buildingBounds = getBounds(nodes.filter(n => n.type !== 'assembly'));
  const bounds = getBounds(visible);
  const span = Math.max(bounds.xMax - bounds.xMin, bounds.yMax - bounds.yMin, 10);
  const minFloor = Math.min(...nodes.filter(n => n.valid).map(n => n.floor));
  const gap = span * (exploded ? 0.28 : 0.095);
  const zFor = (n) => flat || floor !== 'all' ? 0 : (n.floor - minFloor) * gap;
  const raw = (x, y, z = 0) => projectPoint(x, y, z, flat ? 0 : yaw, flat ? Math.PI / 2 : elevation);
  // Include each full floor plate in the camera bounds. Unoccupied corners of
  // the plate can extend beyond the union of individual room projections.
  const floorPlates = [...new Set(visible.map(n => n.floor))].flatMap(level => {
    const spaces = visible.filter(n => n.floor === level && n.type !== 'assembly');
    return spaces.length ? [{ ...getBounds(spaces), floor: level }] : [];
  });
  const extent = [...visible, ...floorPlates].flatMap(n => [raw(n.xMin - 3, n.yMin - 3, zFor(n)), raw(n.xMax + 3, n.yMax + 3, zFor(n) + 3), raw(n.xMin - 3, n.yMax + 3, zFor(n)), raw(n.xMax + 3, n.yMin - 3, zFor(n))]);
  const xs = extent.map(p => p[0]), ys = extent.map(p => p[1]);
  const left = Math.min(...xs, 0), right = Math.max(...xs, 1), top = Math.min(...ys, 0), bottom = Math.max(...ys, 1);
  const scale = Math.min(Math.max(120, viewport.width - 80) / (right - left), Math.max(160, viewport.height - 125) / (bottom - top)) * zoom;
  const project = (x, y, z = 0) => {
    const p = raw(x, y, z);
    return [viewport.width / 2 + (p[0] - (left + right) / 2) * scale, viewport.height / 2 + (p[1] - (top + bottom) / 2) * scale];
  };
  const points = vertices => vertices.map(v => project(...v).join(',')).join(' ');
  const nodeMap = new Map(visible.map(n => [n.id, n]));
  const visibleIds = new Set(nodeMap.keys());
  const center = (n, lift = 0.16) => project((n.xMin + n.xMax) / 2, (n.yMin + n.yMax) / 2, zFor(n) + lift);
  const visibleFloors = [...new Set(visible.map(n => n.floor))].sort((a, b) => a - b);
  const reset = () => { setYaw(-0.48); setElevation(0.68); setZoom(1); };

  const pickPoint = event => {
    const svg = event.currentTarget;
    const matrix = svg.getScreenCTM();
    if (!matrix || dragged.current || floor === 'all') return;
    const click = svg.createSVGPoint();
    click.x = event.clientX; click.y = event.clientY;
    const view = click.matrixTransform(matrix.inverse());
    const [ox, oy] = project(0, 0), [px, py] = project(1, 0), [qx, qy] = project(0, 1);
    const a = px - ox, b = qx - ox, c = py - oy, d = qy - oy;
    const determinant = a * d - b * c;
    if (!determinant) return;
    onPickPoint(((view.x - ox) * d - (view.y - oy) * b) / determinant,
      ((view.y - oy) * a - (view.x - ox) * c) / determinant);
  };

  const renderNode = n => {
    const active = selected === n.id;
    const color = active ? { fill: 'var(--map-selected)', wall: 'var(--map-selected-wall)', stroke: 'var(--map-selected-outline)' } : PALETTE[n.type];
    const z = zFor(n) + 0.05;
    const height = flat ? 0 : n.type === 'room' ? span * 0.025 : span * 0.008;
    const footprint = n.footprint || [[n.xMin, n.yMin], [n.xMax, n.yMin], [n.xMax, n.yMax], [n.xMin, n.yMax]];
    const corners = footprint.map(([x, y]) => [x, y, z]);
    const cp = center(n, height + 0.2);
    const label = n.shortLabel || (n.type === 'room' ? n.id.replace(/^ROOM-/, '').replace(/^\d+-/, '').slice(0, 9) : n.type === 'stairs' ? (floor === 'all' ? 'ST' : 'STAIRS') : n.type === 'assembly' ? 'ASSEMBLY' : '');
    const subject = campus ? `${n.id} · ${n.name}` : `${n.name}, floor ${n.floor}`;
    return <g key={n.id} className="map-room" role={interactive ? 'button' : 'img'} tabIndex={interactive ? 0 : undefined} aria-label={subject} aria-pressed={interactive ? active : undefined}
      onClick={e => { if (!onPickPoint) { e.stopPropagation(); if (interactive && !dragged.current) onSelect(n.id); } }}
      onKeyDown={e => { if (interactive && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(n.id); } }}>
      <title>{subject}</title>
      {!flat && corners.map((a, i) => {
        const b = corners[(i + 1) % corners.length];
        return <polygon key={i} points={points([a, b, [b[0], b[1], z + height], [a[0], a[1], z + height]])} fill={color.wall} stroke={color.stroke} strokeWidth="0.7" />;
      })}
      <polygon points={points(corners.map(c => [c[0], c[1], z + height]))} fill={color.fill} stroke={color.stroke} strokeWidth={active ? 2 : 0.8} />
      {n.type === 'stairs' && Array.from({ length: 6 }, (_, i) => {
        const y = n.yMin + (n.yMax - n.yMin) * (i + 1) / 7;
        const a = project(n.xMin, y, z + height + 0.01), b = project(n.xMax, y, z + height + 0.01);
        return <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="var(--map-stair-outline)" strokeWidth="0.6" />;
      })}
      {showLabels && label && <text x={cp[0]} y={cp[1]} textAnchor="middle" className={`room-label ${n.type === 'assembly' ? 'assembly-label' : ''}`} fontSize={floor === 'all' ? (n.type === 'room' ? 11 : 8) : (n.type === 'room' ? 13 : 10)}>{label}</text>}
      {active && <circle cx={cp[0]} cy={cp[1] - 17} r="5" fill="var(--map-selected-outline)" stroke="white" strokeWidth="2" />}
    </g>;
  };
  const renderCheckpoints = () => checkpoints.map(point => {
    const [x, y] = project(point.campusPosition.x, point.campusPosition.y);
    const active = selected === point.id;
    const canSelect = Boolean(onSelectCheckpoint);
    return <g className={`campus-checkpoint-marker${active ? ' selected' : ''}`} key={point.id} transform={`translate(${x} ${y})`}
      role={canSelect ? 'button' : 'img'} aria-label={`Checkpoint: ${point.name}`} aria-pressed={canSelect ? active : undefined}
      tabIndex={canSelect ? 0 : undefined} pointerEvents={canSelect ? undefined : 'none'}
      onClick={canSelect ? event => { event.stopPropagation(); if (!dragged.current) onSelectCheckpoint(point.id); } : undefined}
      onKeyDown={canSelect ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelectCheckpoint(point.id); } } : undefined}>
      <title>{point.name}</title><path d="M0 1 C-2-3-9-8-9-15a9 9 0 1 1 18 0C9-8 2-3 0 1Z" /><circle cy="-15" r="3" />
      {(active || checkpoints.length <= 6) && <text y="16" textAnchor="middle">{point.name}</text>}
      {point.id === occupiedCheckpointId && <g className="checkpoint-user-position" role="img" aria-label="Your estimated position at the checkpoint" pointerEvents="none">
        <rect x="-18" y="-48" width="36" height="18" rx="4" fill="#426b9b" />
        <text y="-35" textAnchor="middle" style={{ fill: 'white', stroke: 'none', fontSize: 9 }}>YOU</text>
      </g>}
    </g>;
  });

  return <div className="building-scene" ref={sceneRef}>
    <div className="scene-view-toggle segmented" aria-label="Map view">
      <button type="button" className={!flat ? 'selected' : ''} onClick={() => setFlat(false)} aria-pressed={!flat}><Box size={14} />3D view</button>
      <button type="button" className={flat ? 'selected' : ''} onClick={() => { if (floor === 'all') onFloorChange(String(floors[0])); setFlat(true); }} aria-pressed={flat}>2D plan</button>
    </div>
    <div className="scene-context"><span className="status-dot" />{campus ? 'Campus overview' : floor === 'all' ? 'Building overview' : `Floor ${floor}`}<span>·</span>{reference ? 'Reference model' : 'Spatial model'}</div>
    <svg className="scene-svg" viewBox={`0 0 ${viewport.width} ${viewport.height}`} onClick={onPickPoint ? pickPoint : undefined} aria-label={onPickPoint ? (placementLabel ? `${placementLabel} placement map` : campus ? 'Campus checkpoint placement map' : 'Assembly point placement map') : campus ? 'Interactive campus model. Select a building to view its floors.'
      : reference ? 'Interactive building reference model. Select a floor or room.'
      : interactive ? 'Interactive building map. Drag to rotate, use controls to zoom. Select a room to plan a route.' : 'Live building map. Drag to rotate and use controls to zoom. Your position and route update automatically.'}
      onPointerDown={e => { if (e.button !== 0) return; pointer.current = { x: e.clientX, y: e.clientY, yaw, elevation }; dragged.current = false; }}
      onPointerMove={e => {
        if (!pointer.current || flat) return;
        const dx = e.clientX - pointer.current.x, dy = e.clientY - pointer.current.y;
        if (Math.abs(dx) + Math.abs(dy) > 5) { dragged.current = true; e.currentTarget.setPointerCapture(e.pointerId); }
        if (dragged.current) { setYaw(pointer.current.yaw + dx * 0.006); setElevation(Math.min(1.35, Math.max(0.25, pointer.current.elevation + dy * 0.004))); }
      }} onPointerUp={e => { pointer.current = null; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }} onPointerCancel={() => { pointer.current = null; }}>
      <defs><pattern id="site-grid" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.8" fill="var(--map-grid)" /></pattern></defs>
      <rect width={viewport.width} height={viewport.height} fill="url(#site-grid)" />
      {visibleFloors.map(f => {
        const onFloor = visible.filter(n => n.floor === f);
        const structural = onFloor.filter(n => n.type !== 'assembly');
        const b = structural.length ? getBounds(structural) : buildingBounds;
        const z = zFor({ floor: f });
        const pad = span * 0.025;
        const slab = [[b.xMin - pad, b.yMin - pad, z - 0.15], [b.xMax + pad, b.yMin - pad, z - 0.15], [b.xMax + pad, b.yMax + pad, z - 0.15], [b.xMin - pad, b.yMax + pad, z - 0.15]];
        const hole = floorVoids?.[f]?.map(([x, y]) => [x, y, z - 0.15]);
        const label = project(b.xMin - pad, b.yMin - pad, z);
        return <g className="scene-level" key={`${floor}:${f}`}>
          {structural.length > 0 && <>
            {!flat && <polygon points={points([slab[3], slab[2], [slab[2][0], slab[2][1], z - 0.9], [slab[3][0], slab[3][1], z - 0.9]])} fill="var(--map-platform-wall)" />}
            {hole ? <path d={`M${points(slab)}Z M${points(hole)}Z`} fillRule="evenodd" fill="var(--map-platform)" stroke="var(--map-platform-outline)" strokeWidth="1" />
              : <polygon points={points(slab)} fill="var(--map-platform)" stroke="var(--map-platform-outline)" strokeWidth="1" />}
            {!campus && <g transform={`translate(${label[0] - 28},${label[1] - 14})`}><rect x="-14" y="-12" width="32" height="24" rx="5" fill="var(--paper)" stroke="var(--map-platform-outline)" /><text textAnchor="middle" x="2" y="4" fill="var(--map-label)" fontSize="10" fontWeight="600">F{f}</text></g>}
          </>}
          {campus && <g pointerEvents="none">
            {roads.map(road => {
              const width = Math.max(3, road.width * scale);
              return <g key={road.name} className={`campus-road${road.kind === 'path' ? ' campus-path' : ''}`}>
                <title>{road.name}</title>
                <polyline className="road-edge" points={points(road.points)} strokeWidth={width + 2} />
                <polyline className="road-surface" points={points(road.points)} strokeWidth={width} />
              </g>;
            })}
          </g>}
          {[...onFloor].sort((a, b) => {
            if (a.type === 'corridor' && b.type !== 'corridor') return -1;
            if (b.type === 'corridor' && a.type !== 'corridor') return 1;
            const depth = n => ((n.xMin + n.xMax) * Math.sin(yaw) + (n.yMin + n.yMax) * Math.cos(yaw));
            return depth(a) - depth(b);
          }).map(renderNode)}
          {campus && campusGuide.length > 1 && <g className="campus-outdoor-guide" role="img" aria-label="Outdoor guide to the checkpoint" pointerEvents="none">
            <polyline className="outdoor-guide-halo" points={points(campusGuide)} />
            <polyline points={points(campusGuide)} />
            <circle cx={project(...campusGuide[0])[0]} cy={project(...campusGuide[0])[1]} r="5" />
          </g>}
          {campus && renderCheckpoints()}
          {network && <WalkingLayer network={network} guidance={guidance} floor={f} visibleIds={visibleIds} selected={selected} showWalkways={showConnections} showOrigin={!position} campusHandoff={campusHandoff}
            project={(p, level) => project(p[0], p[1], zFor({ floor: level }) + 0.2)} />}
          {position && Number(position.floor) === f && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y)) && (() => {
            const p = project(Number(position.x), Number(position.y), zFor({ floor: f }) + .3);
            return <g className="user-position" transform={`translate(${p[0]},${p[1]})`} role="img" aria-label={placementLabel || 'Your estimated indoor position'} pointerEvents="none"><circle r="13" fill="#426b9b" fillOpacity=".15" /><circle r="6" fill="#426b9b" stroke="white" strokeWidth="2.5" /><rect x="-21" y="-34" width="42" height="18" rx="4" fill="#426b9b" /><text y="-21" textAnchor="middle" fill="white" fontSize="9" fontWeight="700">{placementLabel ? 'WI-FI' : 'YOU'}</text></g>;
          })()}
        </g>;
      })}
    </svg>
    <div className="scene-compass" title="Model axes; geographic north has not been surveyed"><span>Y</span><Crosshair size={26} strokeWidth={1} /><small>X →</small></div>
    <div className="scene-controls">
      <button type="button" className="icon-button" title="Zoom in" aria-label="Zoom in" disabled={zoom >= 2.4} onClick={() => setZoom(z => Math.min(2.4, z + 0.2))}><Plus size={17} /></button>
      <button type="button" className="icon-button" title="Zoom out" aria-label="Zoom out" disabled={zoom <= 0.6} onClick={() => setZoom(z => Math.max(0.6, z - 0.2))}><Minus size={17} /></button>
      <span />
      <button type="button" className="icon-button" title="Rotate building" aria-label="Rotate building" disabled={flat} onClick={() => setYaw(y => y + Math.PI / 6)}><RotateCw size={17} /></button>
      <button type="button" className={`icon-button ${exploded ? 'is-active' : ''}`} title="Separate floors" aria-label="Separate floors" aria-pressed={exploded} disabled={flat || floor !== 'all'} onClick={() => setExploded(v => !v)}><Layers size={17} /></button>
      <button type="button" className="icon-button" title="Reset view" aria-label="Reset view" onClick={reset}><RotateCcw size={17} /></button>
    </div>
    <div className="scene-hint">{placementLabel ? `Click to place the ${placementLabel}` : onPickPoint ? (tracingGuide ? 'Click to trace the outdoor walkway' : 'Click to place the checkpoint') : campus ? 'Select a building or checkpoint' : !interactive ? (flat ? 'Your location updates automatically' : 'Drag to rotate · Automatic location') : flat ? 'Select a space to inspect it' : 'Drag to rotate · Select a space to inspect it'}</div>
  </div>;
}
