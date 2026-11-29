// Geometry comes exclusively from saved spatial bounds, never a list of room IDs.
export function nodeType(node) {
  const id = String(node.id || '').toUpperCase();
  if (id.startsWith('EXIT')) return 'assembly';
  if (id.startsWith('STAIR')) return 'stairs';
  if (id.startsWith('CORRIDOR')) return 'corridor';
  return 'room';
}

export function normalizeNode(node) {
  const number = (key) => {
    const value = node[key] ?? node[key.toLowerCase()];
    return value === null || value === undefined || value === '' ? NaN : Number(value);
  };
  const bounds = { xMin: number('xMin'), xMax: number('xMax'), yMin: number('yMin'), yMax: number('yMax') };
  const floor = Number(node.floor);
  return {
    ...node, ...bounds, floor, type: nodeType(node),
    building: node.building?.trim() || 'Unassigned building',
    valid: Object.values(bounds).every(Number.isFinite) && Number.isInteger(floor)
      && bounds.xMax > bounds.xMin && bounds.yMax > bounds.yMin,
  };
}

export function getBuildings(nodes) {
  return [...new Set(nodes.filter(n => nodeType(n) !== 'assembly').map(n => n.building))].sort();
}

export function buildingNodes(nodes, edges, building) {
  const ids = new Set(nodes.filter(n => n.building === building).map(n => n.id));
  const reachable = new Set(ids);
  // Find configured assembly destinations throughout the connected graph,
  // including blocked links, so the planner can report unavailable routes.
  const exits = new Set(nodes.filter(n => nodeType(n) === 'assembly').map(n => n.id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      if (reachable.has(e.fromNodeId) && !reachable.has(e.toNodeId)) {
        reachable.add(e.toNodeId); changed = true;
      }
      if (reachable.has(e.toNodeId) && !reachable.has(e.fromNodeId)) {
        reachable.add(e.fromNodeId); changed = true;
      }
    }
  }
  return nodes.filter(n => ids.has(n.id) || (exits.has(n.id) && reachable.has(n.id)));
}

export function getBounds(nodes) {
  const valid = nodes.filter(n => n.valid);
  if (!valid.length) return { xMin: 0, xMax: 1, yMin: 0, yMax: 1 };
  return {
    xMin: Math.min(...valid.map(n => n.xMin)), xMax: Math.max(...valid.map(n => n.xMax)),
    yMin: Math.min(...valid.map(n => n.yMin)), yMax: Math.max(...valid.map(n => n.yMax)),
  };
}

export function projectPoint(x, y, z, yaw, elevation) {
  const rx = x * Math.cos(yaw) - y * Math.sin(yaw);
  const ry = x * Math.sin(yaw) + y * Math.cos(yaw);
  return [rx, ry * Math.sin(elevation) - z * Math.cos(elevation)];
}

export function routeIsValid(route, nodes, edges) {
  if (!route?.path?.length) return false;
  const ids = new Set(nodes.filter(n => n.valid !== false).map(n => n.id));
  const connected = (from, to) => edges.some(e => !e.isBlocked && ((e.fromNodeId === from && e.toNodeId === to)
    || (e.toNodeId === from && e.fromNodeId === to)));
  const exit = route.campusHandoff?.exitConnection;
  return route.path.every(n => ids.has(n.id))
    && route.path.slice(1).every((n, i) => connected(route.path[i].id, n.id))
    && (!exit || (ids.has(exit) && connected(route.path[route.path.length - 1].id, exit)));
}
