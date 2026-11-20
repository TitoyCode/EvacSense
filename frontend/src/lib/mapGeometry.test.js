import { buildingNodes, getBounds, getBuildings, normalizeNode, projectPoint, routeIsValid } from './mapGeometry';

const room = (id, floor = 1, building = 'Test building') => normalizeNode({ id, name: id, floor, building, xMin: 0, xMax: 10, yMin: 0, yMax: 8 });

test('new buildings, basement levels and additional floors require no room coordinate lookup', () => {
  const nodes = [room('ROOM-NEW', 8), room('ROOM-B1', -1, 'New wing'), room('EXIT-FIELD', 1, 'Campus')];
  expect(getBuildings(nodes)).toEqual(['New wing', 'Test building']);
  expect(nodes.every(n => n.valid)).toBe(true);
  expect(getBounds(nodes)).toEqual({ xMin: 0, xMax: 10, yMin: 0, yMax: 8 });
});

test('missing, inverted and nonfinite geometry stays invalid instead of appearing at invented coordinates', () => {
  expect(normalizeNode({ id: 'ROOM-A', floor: 1 }).valid).toBe(false);
  expect(normalizeNode({ ...room('ROOM-A'), xMax: -1 }).valid).toBe(false);
  expect(normalizeNode({ ...room('ROOM-A'), xMin: Infinity }).valid).toBe(false);
  expect(normalizeNode({ ...room('ROOM-A'), floor: 1.5 }).valid).toBe(false);
  expect(normalizeNode({ id: 'ROOM-A', floor: 1, xmin: 0, xmax: 2, ymin: 0, ymax: 3 }).valid).toBe(true);
});

test('an external assembly area belongs to connected buildings, including when its path is blocked', () => {
  const nodes = [room('ROOM-A'), room('ROOM-B', 2, 'Other wing'), room('EXIT-A', 1, 'Campus'), room('EXIT-B', 1, 'Campus')];
  const edges = [{ fromNodeId: 'ROOM-A', toNodeId: 'EXIT-A', isBlocked: true }];
  expect(buildingNodes(nodes, edges, 'Test building').map(n => n.id)).toEqual(['ROOM-A', 'EXIT-A']);
});

test('displayed routes are invalidated by a live blockage, removed link or removed room', () => {
  const nodes = [room('ROOM-A'), room('STAIR-A'), room('EXIT-A')];
  const route = { path: nodes };
  const edges = [{ fromNodeId: 'ROOM-A', toNodeId: 'STAIR-A', isBlocked: false }, { fromNodeId: 'EXIT-A', toNodeId: 'STAIR-A', isBlocked: false }];
  expect(routeIsValid(route, nodes, edges)).toBe(true);
  expect(routeIsValid(route, nodes, [{ ...edges[0], isBlocked: true }, edges[1]])).toBe(false);
  expect(routeIsValid(route, nodes, edges.slice(0, 1))).toBe(false);
  expect(routeIsValid(route, nodes.slice(1), edges)).toBe(false);
  expect(routeIsValid(route, [nodes[0], { ...nodes[1], valid: false }, nodes[2]], edges)).toBe(false);
  expect(routeIsValid({ path: [] }, nodes, edges)).toBe(false);
});

test('assembly destinations remain discoverable through a connected adjacent building', () => {
  const nodes = [room('ROOM-A'), room('CORRIDOR-B', 1, 'Other wing'), room('EXIT-B', 1, 'Campus')];
  const edges = [{ fromNodeId: 'ROOM-A', toNodeId: 'CORRIDOR-B' }, { fromNodeId: 'CORRIDOR-B', toNodeId: 'EXIT-B' }];
  expect(buildingNodes(nodes, edges, 'Test building').map(n => n.id)).toEqual(['ROOM-A', 'EXIT-B']);
});

test('3D projection separates elevations and provides a dimensionally faithful top-down view', () => {
  const low = projectPoint(10, 8, 0, -.5, .7), high = projectPoint(10, 8, 5, -.5, .7);
  expect(high[0]).toBe(low[0]); expect(high[1]).toBeLessThan(low[1]);
  const plan = projectPoint(10, 8, 0, 0, Math.PI / 2);
  expect(plan[0]).toBeCloseTo(10); expect(plan[1]).toBeCloseTo(8);
});
