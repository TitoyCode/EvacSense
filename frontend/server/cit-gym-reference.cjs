const building = 'School Gymnasium';
const floor = 1;

function modelSpace(code, name, type, shortLabel, footprint) {
  const xs = footprint.map(([x]) => x);
  const ys = footprint.map(([, y]) => y);
  return {
    id: `B11-${code}`, name, type, shortLabel, building, floor, valid: true, footprint,
    xMin: Math.min(...xs), xMax: Math.max(...xs), yMin: Math.min(...ys), yMax: Math.max(...ys),
  };
}

function rectangle(code, name, type, label, xMin, yMin, xMax, yMax) {
  return modelSpace(code, name, type, label, [[xMin, yMin], [xMax, yMin], [xMax, yMax], [xMin, yMax]]);
}

// Approximate proportions traced from the supplied one-level evacuation poster.
// These are reference spaces. Exit geometry does not create routing links.
const nodes = [
  rectangle('COURT', 'Gym floor', 'room', 'GYM FLOOR', 21, 20, 82, 56),
  rectangle('STAGE', 'Stage', 'room', 'STAGE', 6, 25, 17, 51),
  rectangle('BACKSTAGE', 'Backstage', 'room', 'BACKSTAGE', 2, 25, 6, 51),
  modelSpace('BLEACHERS-TOP', 'Bleachers along the upper aisle', 'room', 'BLEACHERS',
    [[3, 8], [85, 8], [100, 18], [100, 32], [86, 32], [86, 24], [82, 20], [11, 20], [3, 15]]),
  modelSpace('BLEACHERS-BOTTOM', 'Bleachers along the lower aisle', 'room', 'BLEACHERS',
    [[2, 57], [82, 57], [86, 53], [86, 52], [100, 52], [100, 65], [90, 73], [2, 73]]),
  rectangle('UPPER-AISLE', 'Upper perimeter aisle', 'corridor', 'UPPER AISLE', 21, 3, 97, 8),
  rectangle('LOWER-AISLE', 'Lower perimeter aisle', 'corridor', 'LOWER AISLE', 21, 73, 93, 79),
  rectangle('STAGE-PASSAGE', 'Backstage-side passage', 'corridor', '', 0, 15, 2, 57),
  rectangle('COURT-LANDING', 'Court-side landing', 'corridor', 'LANDING', 82, 32, 86, 52),
  rectangle('MAIN-STAIRS', 'Main stairs and landing', 'stairs', 'MAIN STAIRS', 86, 32, 100, 52),
  rectangle('UPPER-EXIT', 'Exit stair at the upper aisle', 'stairs', 'EXIT STAIR', 21, -1, 28, 3),
  rectangle('LOWER-EXIT', 'Exit stair at the lower aisle', 'stairs', 'EXIT STAIR', 21, 79, 28, 83),
];
const aliases = ['CIT-U Gymnasium'];
const reference = { aliases, nodes, floorNames: { [floor]: 'Gym floor' }, postedPlan: false };

function addCitGymReference(campusId, directory, savedNodes) {
  if (campusId !== 'cit-university' || !directory?.legacyCit || directory.references?.B11 ||
      !directory.buildings?.some(entry => entry.id === 'B11' && entry.name === building)) {
    return directory;
  }
  const hasSavedMap = savedNodes.some(node => node.building === building || aliases.includes(node.building));
  return { ...directory, references: { ...directory.references, B11: hasSavedMap ? { aliases } : reference } };
}

module.exports = { addCitGymReference };
