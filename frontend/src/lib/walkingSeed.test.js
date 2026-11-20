import fs from 'fs';
import path from 'path';
import { normalizeNode } from './mapGeometry';
import { buildGuidedRoute, buildWalkingNetwork, segmentCrossesRoom } from './walkingPaths';
import { B1_NAME } from './citCampus';

test('saved B1 geometry provides continuous Ward-to-stairs guidance without intersecting other rooms', () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), '../backend/src/main/java/com/evacsense/config/DatabaseSeeder.java'), 'utf8');
  const pattern = /new Room\("([^"]+)", "([^"]+)", (\d+), (?:"([^"]+)"|CitCampusPlans\.BUILDING), (-?[\d.]+)f, (-?[\d.]+)f, (-?[\d.]+)f, (-?[\d.]+)f\)/g;
  const nodes = [...source.matchAll(pattern)].map(m => normalizeNode({ id: m[1], name: m[2], floor: Number(m[3]), building: m[4] || B1_NAME, xMin: Number(m[5]), xMax: Number(m[6]), yMin: Number(m[7]), yMax: Number(m[8]) }));
  const edges = [...source.matchAll(/new Edge\("([^"]+)", "([^"]+)", ([\d.]+)f, false\)/g)].map((m, i) => ({ id: i + 1, fromNodeId: m[1], toNodeId: m[2], weight: Number(m[3]), isBlocked: false }));
  const network = buildWalkingNetwork(nodes, edges);
  const route = { path: ['ROOM-4-WARD', 'CORRIDOR-4A', 'STAIR-MAIN-F4', 'STAIR-MAIN-F3', 'STAIR-MAIN-F2', 'STAIR-MAIN-F1', 'EXIT-CIT-FIELD'].map(id => nodes.find(n => n.id === id)) };
  const guidance = buildGuidedRoute(route, network);
  expect(guidance.issues).toEqual([]); expect(guidance.transitions).toHaveLength(3);
  expect(guidance.sections.map(s => s.floor)).toEqual([4, 3, 2, 1]);
  for (const section of guidance.sections) {
    for (let i = 1; i < section.points.length; i++) {
      const a = section.points[i - 1], b = section.points[i];
      expect(a[0] === b[0] || a[1] === b[1]).toBe(true);
      nodes.filter(n => n.floor === section.floor && n.type === 'room').forEach(room => expect(segmentCrossesRoom(a, b, room)).toBe(false));
    }
  }
});
