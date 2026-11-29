import { getBounds } from './mapGeometry';

const EPS = 0.00001;
const CLEARANCE = 0.18;
const APPROACH = 0.25;
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const middle = n => [(n.xMin + n.xMax) / 2, (n.yMin + n.yMax) / 2];
const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const same = (a, b) => distance(a, b) < EPS;
const unique = values => [...new Set(values.map(v => Number(v.toFixed(5))))].sort((a, b) => a - b);
const inside = (p, r) => p[0] > r.xMin + EPS && p[0] < r.xMax - EPS && p[1] > r.yMin + EPS && p[1] < r.yMax - EPS;
const within = (p, r) => p[0] >= r.xMin - EPS && p[0] <= r.xMax + EPS && p[1] >= r.yMin - EPS && p[1] <= r.yMax + EPS;
const expand = (n, padding) => ({ ...n, xMin: n.xMin - padding, xMax: n.xMax + padding, yMin: n.yMin - padding, yMax: n.yMax + padding });

export function simplifyWalkingPath(points) {
  const result = [];
  for (const p of points) {
    if (result.length && same(result[result.length - 1], p)) continue;
    while (result.length > 1) {
      const a = result[result.length - 2], b = result[result.length - 1];
      const collinear = Math.abs((b[0] - a[0]) * (p[1] - b[1]) - (b[1] - a[1]) * (p[0] - b[0])) < EPS;
      const forward = (b[0] - a[0]) * (p[0] - b[0]) + (b[1] - a[1]) * (p[1] - b[1]) >= 0;
      if (!collinear || !forward) break;
      result.pop();
    }
    result.push(p);
  }
  return result;
}

export function segmentCrossesRoom(a, b, room) {
  if (Math.abs(a[0] - b[0]) < EPS) return a[0] > room.xMin + EPS && a[0] < room.xMax - EPS
    && Math.max(Math.min(a[1], b[1]), room.yMin) < Math.min(Math.max(a[1], b[1]), room.yMax) - EPS;
  if (Math.abs(a[1] - b[1]) < EPS) return a[1] > room.yMin + EPS && a[1] < room.yMax - EPS
    && Math.max(Math.min(a[0], b[0]), room.xMin) < Math.min(Math.max(a[0], b[0]), room.xMax) - EPS;
  return true;
}

// Small priority queue for the rectilinear visibility graph. No fixed grid size
// or room IDs: candidate tracks come from saved wall boundaries.
class Queue {
  items = [];
  push(item) {
    const a = this.items; a.push(item); let i = a.length - 1;
    while (i > 0) { const parent = (i - 1) >> 1; if (a[parent].score <= item.score) break; a[i] = a[parent]; i = parent; }
    a[i] = item;
  }
  pop() {
    const a = this.items, first = a[0], last = a.pop();
    if (a.length) {
      let i = 0;
      while (i * 2 + 1 < a.length) {
        let child = i * 2 + 1;
        if (child + 1 < a.length && a[child + 1].score < a[child].score) child++;
        if (last.score <= a[child].score) break;
        a[i] = a[child]; i = child;
      }
      a[i] = last;
    }
    return first;
  }
}

function findWalkingPath(start, end, context, bounds = context.bounds, allowedRoomId) {
  const obstacles = context.rooms.filter(n => n.id !== allowedRoomId).map(n => expand(n, CLEARANCE));
  const free = p => within(p, bounds) && !obstacles.some(r => inside(p, r));
  if (!free(start) || !free(end)) return null;
  if (same(start, end)) return [start];
  const clear = (a, b) => !obstacles.some(r => segmentCrossesRoom(a, b, r));
  // Prefer the simplest turns before constructing the full visibility graph.
  if ((Math.abs(start[0] - end[0]) < EPS || Math.abs(start[1] - end[1]) < EPS) && clear(start, end)) return [start, end];
  for (const bend of [[end[0], start[1]], [start[0], end[1]]]) {
    if (free(bend) && clear(start, bend) && clear(bend, end)) return simplifyWalkingPath([start, bend, end]);
  }
  const xs = unique([start[0], end[0], bounds.xMin, bounds.xMax, ...obstacles.flatMap(r => [r.xMin, r.xMax])].filter(v => v >= bounds.xMin && v <= bounds.xMax));
  const ys = unique([start[1], end[1], bounds.yMin, bounds.yMax, ...obstacles.flatMap(r => [r.yMin, r.yMax])].filter(v => v >= bounds.yMin && v <= bounds.yMax));
  const width = xs.length;
  const positions = ys.flatMap(y => xs.map(x => [x, y]));
  const passable = positions.map(free);
  const index = p => ys.findIndex(y => Math.abs(y - p[1]) < EPS) * width + xs.findIndex(x => Math.abs(x - p[0]) < EPS);
  const source = index(start), destination = index(end), queue = new Queue();
  const costs = new Map([[source * 3, 0]]), previous = new Map();
  queue.push({ key: source * 3, cost: 0, score: distance(start, end) });
  while (queue.items.length) {
    const current = queue.pop();
    if (current.cost !== costs.get(current.key)) continue;
    const i = Math.floor(current.key / 3), direction = current.key % 3;
    if (i === destination) {
      const path = []; let key = current.key;
      while (key !== undefined) { path.unshift(positions[Math.floor(key / 3)]); key = previous.get(key); }
      return simplifyWalkingPath(path);
    }
    const x = i % width, y = Math.floor(i / width);
    const neighbors = [[x - 1, y, 1], [x + 1, y, 1], [x, y - 1, 2], [x, y + 1, 2]];
    for (const [nx, ny, nextDirection] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= ys.length) continue;
      const next = ny * width + nx;
      if (!passable[next] || !clear(positions[i], positions[next])) continue;
      const cost = current.cost + distance(positions[i], positions[next]) + (direction && direction !== nextDirection ? 0.3 : 0);
      const key = next * 3 + nextDirection;
      if (cost >= (costs.get(key) ?? Infinity)) continue;
      costs.set(key, cost); previous.set(key, current.key);
      queue.push({ key, cost, score: cost + distance(positions[next], end) });
    }
  }
  return null;
}

function corridorSpine(corridor, context) {
  const horizontal = corridor.xMax - corridor.xMin >= corridor.yMax - corridor.yMin;
  const lo = horizontal ? corridor.yMin : corridor.xMin, hi = horizontal ? corridor.yMax : corridor.xMax;
  const from = horizontal ? corridor.xMin : corridor.yMin, to = horizontal ? corridor.xMax : corridor.yMax;
  const cuts = unique([lo, hi, ...context.rooms.flatMap(r => horizontal ? [r.yMin - CLEARANCE, r.yMax + CLEARANCE] : [r.xMin - CLEARANCE, r.xMax + CLEARANCE])].filter(v => v >= lo && v <= hi));
  const candidates = cuts.slice(1).map((v, i) => (v + cuts[i]) / 2);
  candidates.push((lo + hi) / 2);
  let best;
  for (const position of candidates) {
    const blocked = context.rooms.map(r => expand(r, CLEARANCE)).filter(r => horizontal
      ? position > r.yMin + EPS && position < r.yMax - EPS : position > r.xMin + EPS && position < r.xMax - EPS)
      .map(r => horizontal ? [Math.max(from, r.xMin), Math.min(to, r.xMax)] : [Math.max(from, r.yMin), Math.min(to, r.yMax)])
      .filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
    const intervals = []; let cursor = from;
    for (const [a, b] of blocked) { if (a > cursor + EPS) intervals.push([cursor, a]); cursor = Math.max(cursor, b); }
    if (cursor < to - EPS) intervals.push([cursor, to]);
    const score = intervals.reduce((total, [a, b]) => total + b - a, 0);
    if (!best || score > best.score + EPS || (Math.abs(score - best.score) < EPS && Math.abs(position - (lo + hi) / 2) < Math.abs(best.position - (lo + hi) / 2))) best = { horizontal, position, intervals, score };
  }
  return best;
}

function spinePoint(node, reference, context) {
  const spine = context.spines.get(node.id);
  if (!spine?.intervals.length) return null;
  return spine.intervals.map(([lo, hi]) => spine.horizontal
    ? [clamp(reference[0], lo, hi), spine.position] : [spine.position, clamp(reference[1], lo, hi)])
    .sort((a, b) => distance(a, reference) - distance(b, reference))[0];
}

function landingPoint(node, context) {
  const center = middle(node), obstacles = context.rooms.map(n => expand(n, CLEARANCE));
  const free = p => within(p, node) && !obstacles.some(r => inside(p, r));
  if (free(center)) return center;
  const xs = unique([center[0], node.xMin + APPROACH, node.xMax - APPROACH, ...obstacles.flatMap(r => [r.xMin, r.xMax])].filter(x => x >= node.xMin && x <= node.xMax));
  const ys = unique([center[1], node.yMin + APPROACH, node.yMax - APPROACH, ...obstacles.flatMap(r => [r.yMin, r.yMax])].filter(y => y >= node.yMin && y <= node.yMax));
  return ys.flatMap(y => xs.map(x => [x, y])).filter(free).sort((a, b) => distance(a, center) - distance(b, center))[0] || null;
}

function doorOptions(node, reference) {
  const center = middle(node), inset = Math.min(APPROACH, (node.xMax - node.xMin) / 4, (node.yMax - node.yMin) / 4);
  const measured = node.doorX !== null && node.doorX !== undefined && node.doorY !== null && node.doorY !== undefined;
  const doors = measured ? [[Number(node.doorX), Number(node.doorY)]] : [
    [center[0], node.yMin], [center[0], node.yMax], [node.xMin, center[1]], [node.xMax, center[1]],
    [clamp(reference[0], node.xMin + inset, node.xMax - inset), node.yMin], [clamp(reference[0], node.xMin + inset, node.xMax - inset), node.yMax],
    [node.xMin, clamp(reference[1], node.yMin + inset, node.yMax - inset)], [node.xMax, clamp(reference[1], node.yMin + inset, node.yMax - inset)],
  ];
  return doors.filter((p, i) => doors.findIndex(q => same(p, q)) === i).flatMap(point => {
    if (measured) {
      for (const boundary of [node.xMin, node.xMax]) if (Math.abs(point[0] - boundary) < 0.001) point[0] = boundary;
      for (const boundary of [node.yMin, node.yMax]) if (Math.abs(point[1] - boundary) < 0.001) point[1] = boundary;
    }
    if (!within(point, node)) return [];
    const normals = [];
    if (Math.abs(point[0] - node.xMin) < EPS) normals.push([-1, 0]);
    if (Math.abs(point[0] - node.xMax) < EPS) normals.push([1, 0]);
    if (Math.abs(point[1] - node.yMin) < EPS) normals.push([0, -1]);
    if (Math.abs(point[1] - node.yMax) < EPS) normals.push([0, 1]);
    return normals.map(normal => ({ point: [point[0] + normal[0] * APPROACH, point[1] + normal[1] * APPROACH], door: { nodeId: node.id, point, estimated: !measured } }));
  });
}

export function buildWalkingNetwork(nodes, edges) {
  const nodeMap = new Map(nodes.filter(n => n.valid).map(n => [n.id, n]));
  const contexts = new Map();
  const contextFor = (floor, buildings, exterior = []) => {
    const names = [...new Set(buildings)].sort(), key = `${floor}:${names.join('|')}:${exterior.map(n => n.id).join('|')}`;
    if (contexts.has(key)) return contexts.get(key);
    const onFloor = nodes.filter(n => n.valid && n.floor === floor && n.type !== 'assembly' && names.includes(n.building));
    const context = { bounds: getBounds([...onFloor, ...exterior]), rooms: onFloor.filter(n => n.type === 'room'), spines: new Map(), floor };
    onFloor.filter(n => n.type === 'corridor').forEach(n => context.spines.set(n.id, corridorSpine(n, context)));
    contexts.set(key, context); return context;
  };
  const anchor = (node, other, context) => node.type === 'corridor' ? spinePoint(node, other, context) : landingPoint(node, context);
  const links = edges.map(edge => {
    const a = nodeMap.get(edge.fromNodeId), b = nodeMap.get(edge.toNodeId);
    const result = { ...edge, points: [], doors: [] };
    if (!a || !b) return { ...result, issue: 'Missing space geometry.' };
    if (a.floor !== b.floor) {
      if (a.type !== 'stairs' || b.type !== 'stairs') return { ...result, issue: 'Different floors must connect through mapped stair landings.' };
      const from = landingPoint(a, contextFor(a.floor, [a.building])), to = landingPoint(b, contextFor(b.floor, [b.building]));
      return from && to ? { ...result, transition: { from, to, fromFloor: a.floor, toFloor: b.floor } } : { ...result, issue: 'A stair landing overlaps a room.' };
    }
    const context = contextFor(a.floor, [a.building, b.building], [a, b].filter(n => n.type === 'assembly'));
    const optionsA = a.type === 'room' ? doorOptions(a, middle(b)) : [{}];
    const optionsB = b.type === 'room' ? doorOptions(b, middle(a)) : [{}];
    let best;
    for (const optionA of optionsA) for (const optionB of optionsB) {
      const start = optionA.point || anchor(a, optionB.point || middle(b), context);
      const end = optionB.point || anchor(b, start || middle(a), context);
      if (!start || !end) continue;
      const walking = findWalkingPath(start, end, context);
      if (!walking) continue;
      const points = simplifyWalkingPath([...(optionA.door ? [optionA.door.point] : []), ...walking, ...(optionB.door ? [optionB.door.point] : [])]);
      const length = points.slice(1).reduce((total, p, i) => total + distance(points[i], p), 0);
      const score = length + (optionA.door ? distance(middle(a), optionA.door.point) : 0) + (optionB.door ? distance(middle(b), optionB.door.point) : 0);
      if (!best || score < best.score) best = { ...result, floor: a.floor, points, doors: [optionA.door, optionB.door].filter(Boolean), score };
    }
    return best || { ...result, issue: 'No continuous walking path around the saved room boundaries.' };
  });
  const spines = nodes.filter(n => n.valid && n.type === 'corridor').flatMap(n => {
    const spine = contextFor(n.floor, [n.building]).spines.get(n.id);
    return (spine?.intervals || []).map(([a, b], i) => ({ id: `${n.id}-${i}`, nodeId: n.id, floor: n.floor, points: spine.horizontal ? [[a, spine.position], [b, spine.position]] : [[spine.position, a], [spine.position, b]] }));
  });
  const bridge = (node, start, end) => {
    if (same(start, end)) return [start];
    const context = contextFor(node.floor, [node.building]);
    return findWalkingPath(start, end, context, node, node.type === 'room' ? node.id : undefined);
  };
  return { links, spines, nodeMap, bridge };
}

export function buildGuidedRoute(route, network, position) {
  const result = { sections: [], transitions: [], doors: [], issues: [] };
  if (!route?.path?.length) return result;
  let section = null, lastPoint = null;
  const add = (floor, points) => {
    if (!section || section.floor !== floor) { section = { floor, points: [] }; result.sections.push(section); }
    section.points.push(...points); section.points = simplifyWalkingPath(section.points);
    lastPoint = points[points.length - 1];
  };
  if (!position && route.campusHandoff && route.path.length === 1) {
    const exitApproach = network.nodeMap.get(route.path[0].id);
    if (exitApproach?.valid) add(exitApproach.floor, [middle(exitApproach)]);
  }
  for (let i = 0; i < route.path.length - 1; i++) {
    const a = network.nodeMap.get(route.path[i].id), b = network.nodeMap.get(route.path[i + 1].id);
    const link = network.links.find(e => (e.fromNodeId === a?.id && e.toNodeId === b?.id) || (e.toNodeId === a?.id && e.fromNodeId === b?.id));
    if (!link || link.issue || link.isBlocked) { result.issues.push(link?.issue || 'A route connection is missing or blocked.'); continue; }
    const reversed = link.fromNodeId !== a.id;
    const start = link.transition ? (reversed ? link.transition.to : link.transition.from) : (reversed ? link.points[link.points.length - 1] : link.points[0]);
    if (section && section.floor === a.floor && lastPoint && !same(lastPoint, start)) {
      const connecting = network.bridge(a, lastPoint, start);
      if (!connecting) { result.issues.push(`No walking connection through ${a.name}.`); continue; }
      add(a.floor, connecting);
    }
    if (link.transition) {
      const end = reversed ? link.transition.from : link.transition.to;
      add(a.floor, [start]);
      result.transitions.push({ edgeId: link.id, fromNodeId: a.id, toNodeId: b.id, from: start, to: end, fromFloor: a.floor, toFloor: b.floor });
      section = null; add(b.floor, [end]);
    } else {
      add(a.floor, reversed ? [...link.points].reverse() : link.points);
      result.doors.push(...link.doors);
    }
  }
  if (position && !result.issues.length) {
    const origin = network.nodeMap.get(route.path[0].id);
    const point = [Number(position.x), Number(position.y)];
    if (!origin || !point.every(Number.isFinite) || Number(position.floor) !== origin.floor || !within(point, origin)) {
      result.issues.push('The detected position does not match the route origin. Waiting for an updated location.');
    } else if (result.sections.length) {
      const first = result.sections[0];
      const approach = network.bridge(origin, point, first.points[0]);
      if (!approach) result.issues.push('The detected position cannot reach the mapped doorway. Review the floor plan.');
      else first.points = simplifyWalkingPath([...approach, ...first.points]);
    } else if (origin.type === 'assembly' || route.campusHandoff) add(origin.floor, [point]);
  }
  return result;
}
