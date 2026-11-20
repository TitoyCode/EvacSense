const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { B1_NAME, b1Floors, citReferenceDirectory } = require('../frontend/src/lib/citCampus.js');
const { normalizeNode } = require('../frontend/src/lib/mapGeometry.js');
const { shortestRoute } = require('../frontend/server/maps.cjs');

const root = resolve(__dirname, '..');
const output = process.argv[2];
if (!output) throw new Error('Pass the output path for the CIT map export.');

const database = new DatabaseSync(resolve(root, 'backend/evacsense.sqlite'), { readOnly: true });
let nodes, edges;
try {
  nodes = database.prepare('select id, name, building, floor, xMin, xMax, yMin, yMax, door_x as doorX, door_y as doorY from rooms order by id').all();
  edges = database.prepare('select fromNodeId, toNodeId, weight, isBlocked from edges order by id').all().map(edge => ({
    ...edge, id: [edge.fromNodeId, edge.toNodeId].sort().join(':'), isBlocked: Boolean(edge.isBlocked),
  }));
} finally {
  database.close();
}

const ids = new Set(nodes.map(node => node.id));
if (!nodes.some(node => node.building === B1_NAME) || nodes.some(node => !normalizeNode(node).valid)
    || edges.some(edge => !ids.has(edge.fromNodeId) || !ids.has(edge.toNodeId) || !(edge.weight > 0))
    || new Set(edges.map(edge => edge.id)).size !== edges.length
    || nodes.some(node => !shortestRoute(nodes, edges, node.id))) {
  throw new Error('The saved CIT routing graph has invalid geometry or incomplete paths.');
}

const records = [
  ...nodes.map(data => ({ kind: 'node', id: data.id, data })),
  ...edges.map(data => ({ kind: 'edge', id: data.id, data })),
];
for (const floor of b1Floors) {
  const png = readFileSync(resolve(root, `backend/src/main/resources/cit-plans/floor-${floor}.png`));
  const data = { building: B1_NAME, floor, image: `data:image/png;base64,${png.toString('base64')}` };
  if (Buffer.byteLength(JSON.stringify(data)) > 4_000_000) throw new Error(`Floor ${floor} is too large for the reference-plan endpoint.`);
  records.push({ kind: 'floor', id: JSON.stringify([B1_NAME, floor]), data });
}

const campus = { id: 'cit-university', name: 'Cebu Institute of Technology – University', domains: ['cit.edu', 'student.cit.edu'] };
writeFileSync(output, JSON.stringify({ campus, directory: citReferenceDirectory, records }));
console.log(`Exported ${citReferenceDirectory.buildings.length} locations, ${nodes.length} spaces, ${edges.length} links, and ${b1Floors.length} posted plans.`);
