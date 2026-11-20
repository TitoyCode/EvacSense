import { normalizeNode } from './mapGeometry';
import { buildGuidedRoute, buildWalkingNetwork, segmentCrossesRoom } from './walkingPaths';

const node = (id, bounds, floor = 1) => normalizeNode({ id, name: id, building: 'Test', floor, ...bounds });
const edge = (id, fromNodeId, toNodeId) => ({ id, fromNodeId, toNodeId, isBlocked: false });
const box = (xMin, xMax, yMin, yMax) => ({ xMin, xMax, yMin, yMax });
const assertOrthogonal = points => points.slice(1).forEach((p, i) => expect(p[0] === points[i][0] || p[1] === points[i][1]).toBe(true));

test('a detected position connects through the origin room doorway without teleporting to it', () => {
  const nodes = [node('ROOM-A', box(10, 20, 0, 10)), node('CORRIDOR-A', box(0, 30, 10, 14))];
  const network = buildWalkingNetwork(nodes, [edge(1, 'ROOM-A', 'CORRIDOR-A')]);
  const guidance = buildGuidedRoute({ path: nodes }, network, { x: 12, y: 3, floor: 1 });
  expect(guidance.issues).toEqual([]); expect(guidance.sections[0].points[0]).toEqual([12, 3]);
  assertOrthogonal(guidance.sections[0].points);
  expect(buildGuidedRoute({ path: nodes }, network, { x: 12, y: 3, floor: 2 }).issues).toHaveLength(1);
});

test('guidance leaves a room at its wall and continues down the corridor without a centre-point detour', () => {
  const nodes = [node('ROOM-A', box(10, 20, 0, 10)), node('CORRIDOR-A', box(0, 30, 10, 14)), node('STAIR-A', box(0, 4, 10, 14))];
  const network = buildWalkingNetwork(nodes, [edge(1, 'ROOM-A', 'CORRIDOR-A'), edge(2, 'CORRIDOR-A', 'STAIR-A')]);
  const guidance = buildGuidedRoute({ path: nodes }, network);
  expect(guidance.issues).toEqual([]); expect(guidance.sections).toHaveLength(1);
  expect(guidance.sections[0].points[0]).toEqual([15, 10]);
  assertOrthogonal(guidance.sections[0].points);
  expect(guidance.sections[0].points.some(p => p[0] === 2)).toBe(true);
});

test('walkways turn around another room instead of crossing its walls', () => {
  const nodes = [node('ROOM-A', box(0, 12, 24, 32)), node('ROOM-OBSTACLE', box(0, 10, 12, 22)), node('CORRIDOR-A', box(0, 40, 8, 12))];
  const network = buildWalkingNetwork(nodes, [edge(1, 'ROOM-A', 'CORRIDOR-A')]);
  expect(network.links[0].issue).toBeUndefined();
  assertOrthogonal(network.links[0].points);
  network.links[0].points.slice(1).forEach((p, i) => expect(segmentCrossesRoom(network.links[0].points[i], p, nodes[1])).toBe(false));
});

test('a recorded doorway overrides the estimated room exit', () => {
  const room = { ...node('ROOM-A', box(10, 20, 0, 10)), doorX: 18, doorY: 10 };
  const network = buildWalkingNetwork([room, node('CORRIDOR-A', box(0, 30, 10, 14))], [edge(1, 'ROOM-A', 'CORRIDOR-A')]);
  expect(network.links[0].points[0]).toEqual([18, 10]);
  expect(network.links[0].doors[0].estimated).toBe(false);
});

test('different floor coordinates use paired stair landings without drawing a flying diagonal', () => {
  const nodes = [node('STAIR-UPPER', box(0, 4, 0, 4), 2), node('STAIR-LOWER', box(20, 24, 30, 34), 1)];
  const network = buildWalkingNetwork(nodes, [edge(1, nodes[0].id, nodes[1].id)]);
  expect(network.links[0].points).toEqual([]);
  const guidance = buildGuidedRoute({ path: nodes }, network);
  expect(guidance.transitions).toHaveLength(1); expect(guidance.transitions[0].toFloor).toBe(1);
  expect(guidance.sections.every(s => s.points.length === 1)).toBe(true);
});

test('sealed spaces and cross-floor room links are reported instead of inventing shortcuts', () => {
  const nodes = [node('ROOM-A', box(0, 10, 0, 10)), node('ROOM-B', box(10, 20, 0, 10)), node('CORRIDOR-A', box(20, 24, 0, 10))];
  const sealed = buildWalkingNetwork(nodes, [edge(1, 'ROOM-A', 'CORRIDOR-A')]);
  expect(sealed.links[0].issue).toBeDefined();
  const crossFloor = buildWalkingNetwork([nodes[0], { ...nodes[2], floor: 2 }], [edge(2, 'ROOM-A', 'CORRIDOR-A')]);
  expect(crossFloor.links[0].issue).toContain('stair landings');
});

test('a blocked pathway never produces active walking guidance', () => {
  const nodes = [node('ROOM-A', box(0, 10, 0, 10)), node('CORRIDOR-A', box(0, 20, 10, 14))];
  const guidance = buildGuidedRoute({ path: nodes }, buildWalkingNetwork(nodes, [{ ...edge(1, 'ROOM-A', 'CORRIDOR-A'), isBlocked: true }]));
  expect(guidance.issues).toHaveLength(1); expect(guidance.sections).toEqual([]);
});
