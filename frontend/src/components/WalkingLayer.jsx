import React from 'react';

function arrows(points) {
  const result = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let t = 26; t < length - 10; t += 48) {
      result.push({ x: a[0] + (b[0] - a[0]) * t / length, y: a[1] + (b[1] - a[1]) * t / length, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI });
    }
  }
  return result;
}

export default function WalkingLayer({ network, guidance, floor, visibleIds, project, showWalkways, selected, showOrigin = true, campusHandoff }) {
  const screen = points => points.map(p => project(p, floor));
  const pointsString = points => points.map(p => p.join(',')).join(' ');
  const links = network.links.filter(e => e.floor === floor && !e.issue && visibleIds.has(e.fromNodeId) && visibleIds.has(e.toNodeId));
  const sections = guidance && !guidance.issues.length ? guidance.sections.filter(s => s.floor === floor && s.points.length > 1) : [];
  const doors = links.flatMap(e => e.doors).filter((door, i, list) => list.findIndex(d => d.nodeId === door.nodeId && d.point[0] === door.point[0] && d.point[1] === door.point[1]) === i);
  const landings = guidance && !guidance.issues.length ? guidance.transitions.flatMap(t => {
    if (t.fromFloor === floor) return [{ ...t, point: t.from, text: `${t.toFloor < t.fromFloor ? '↓' : '↑'} Stairs to F${t.toFloor}`, leaving: true }];
    if (t.toFloor === floor && !guidance.transitions.some(next => next.fromNodeId === t.toNodeId)) return [{ ...t, point: t.to, text: `Stairs from F${t.fromFloor}` }];
    return [];
  }) : [];
  const origin = guidance?.sections[0];
  const destination = guidance?.sections[guidance.sections.length - 1];

  return <g className="walking-layer" pointerEvents="none">
    {showWalkways && <g className="walkway-network">
      {network.spines.filter(s => s.floor === floor && visibleIds.has(s.nodeId)).map(s => <polyline key={s.id} className="corridor-road" points={pointsString(screen(s.points))} fill="none" stroke="var(--roadbed)" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />)}
      {links.map(e => {
        const points = screen(e.points), middle = points[Math.floor(points.length / 2)];
        return <g key={e.id}><polyline className="walking-link" data-edge-id={e.id} points={pointsString(points)} fill="none" stroke={e.isBlocked ? 'var(--signal)' : 'var(--wayline)'} strokeWidth={e.isBlocked ? 4 : 3} strokeDasharray={e.isBlocked ? '5 4' : undefined} strokeLinecap="round" strokeLinejoin="round" />{e.isBlocked && middle && <g transform={`translate(${middle[0]},${middle[1]})`}><circle r="7" fill="var(--signal-soft)" /><path d="m-3-3 6 6m0-6-6 6" stroke="var(--signal)" strokeWidth="2" /></g>}</g>;
      })}
    </g>}
    {sections.map((s, i) => {
      const points = screen(s.points);
      return <g key={i} className="walking-route"><polyline points={pointsString(points)} fill="none" stroke="var(--route-halo)" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" />
        <polyline className="route-line" data-floor={floor} points={pointsString(points)} fill="none" stroke="var(--route)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        {arrows(points).map((a, j) => <path key={j} d="m-4-3 4 3-4 3" transform={`translate(${a.x},${a.y}) rotate(${a.angle})`} fill="none" stroke="var(--route-arrow)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />)}
      </g>;
    })}
    {doors.filter(d => showWalkways || guidance?.doors.some(routeDoor => routeDoor.nodeId === d.nodeId)).map((door, i) => {
      const p = project(door.point, floor), active = selected === door.nodeId || guidance?.doors.some(d => d.nodeId === door.nodeId);
      return <g key={`${door.nodeId}-${i}`} className="doorway-marker" transform={`translate(${p[0]},${p[1]})`}><title>{door.estimated ? 'Estimated doorway' : 'Measured doorway'} · {network.nodeMap.get(door.nodeId)?.name}</title><rect x="-3.5" y="-3.5" width="7" height="7" rx="1.5" fill={active ? 'var(--route)' : 'var(--paper)'} stroke={active ? 'white' : 'var(--map-outline)'} strokeWidth="1.5" /></g>;
    })}
    {showOrigin && origin?.floor === floor && origin.points.length > 0 && !guidance.issues.length && (() => {
      const p = project(origin.points[0], floor);
      return <g className="route-start" transform={`translate(${p[0]},${p[1]})`}><circle r="7" fill="var(--route)" stroke="white" strokeWidth="2.5" /><text y="-13" textAnchor="middle" fill="var(--success)" fontSize="11" fontWeight="700" paintOrder="stroke" stroke="var(--map-label-halo)" strokeWidth="4">START</text></g>;
    })()}
    {destination?.floor === floor && destination.points.length > 0 && !guidance.issues.length && (() => {
      const p = project(destination.points[destination.points.length - 1], floor);
      return <g className="route-destination" transform={`translate(${p[0]},${p[1]})`}>
        <circle r="7" fill="var(--route)" stroke="white" strokeWidth="2.5" />
        {!campusHandoff && <path d="m-3 0 2 2 4-4" fill="none" stroke="white" strokeWidth="1.5" />}
        <rect x="-49" y="-33" width="98" height="21" rx="4" fill="var(--success)" />
        <text y="-19" textAnchor="middle" fill="white" fontSize="9" fontWeight="600">{campusHandoff ? 'EXIT APPROACH' : 'ASSEMBLY'}</text>
      </g>;
    })()}
    {landings.map((landing, i) => {
      const p = project(landing.point, floor), width = landing.text.length * 5.2 + 16;
      return <g key={i} className="stair-transition" data-from-floor={landing.fromFloor} data-to-floor={landing.toFloor} transform={`translate(${p[0]},${p[1]})`}><circle r="5" fill="var(--map-stair-outline)" stroke="white" strokeWidth="2" /><line y1="-5" y2="-20" stroke="var(--map-stair-outline)" strokeWidth="1" /><rect x={-width / 2} y="-39" width={width} height="20" rx="4" fill="var(--warning-soft)" stroke="var(--map-stair-wall)" /><text textAnchor="middle" y="-26" fill="var(--warning)" fontSize="10" fontWeight="600">{landing.text}</text></g>;
    })}
  </g>;
}
