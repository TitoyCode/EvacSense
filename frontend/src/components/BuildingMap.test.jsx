import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import BuildingMap from './BuildingMap';
import { apiRequest } from '../lib/api';
import { B1_NAME, citReferenceDirectory } from '../lib/citCampus';
import { addCitGymReference } from '../../server/cit-gym-reference.cjs';

jest.mock('../lib/api');
const nodes = [
  { id: 'ROOM-801', name: 'New laboratory', floor: 8, building: 'New building', xMin: 0, xMax: 10, yMin: 0, yMax: 8 },
  { id: 'STAIR-8', name: 'Upper stairs', floor: 8, building: 'New building', xMin: 10, xMax: 14, yMin: 0, yMax: 8 },
  { id: 'STAIR-1', name: 'Ground stairs', floor: 1, building: 'New building', xMin: 10, xMax: 14, yMin: 0, yMax: 8 },
  { id: 'EXIT-FIELD', name: 'Assembly field', floor: 1, building: 'Campus', xMin: -20, xMax: -10, yMin: 0, yMax: 8 },
];
const edges = [{ id: 1, fromNodeId: 'ROOM-801', toNodeId: 'STAIR-8', isBlocked: false, weight: 5 }, { id: 2, fromNodeId: 'STAIR-8', toNodeId: 'STAIR-1', isBlocked: false, weight: 5 }, { id: 3, fromNodeId: 'STAIR-1', toNodeId: 'EXIT-FIELD', isBlocked: false, weight: 10 }];
let host, root;
beforeEach(() => { global.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); apiRequest.mockReset(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const props = { token: 'test', rawNodes: nodes, edges, loading: false, error: '', onRefresh: jest.fn(), canManage: true };
const render = async extra => { await act(async () => { root.render(<BuildingMap {...props} {...extra} />); }); };
const click = async element => { await act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text));

test('the CIT campus model opens B1 in 3D and keeps unavailable buildings selectable', async () => {
  const labs = [
    { ...nodes[0], id: 'ROOM-101', name: 'Computer Laboratory 101', building: B1_NAME, floor: 1 },
    { ...nodes[0], id: 'ROOM-301', name: 'Lecture Room 301', building: B1_NAME, floor: 3 },
  ];
  apiRequest.mockResolvedValue({ image: 'data:image/png;base64,plan', citReference: true });
  await render({ rawNodes: labs, edges: [], campusDirectory: true });
  expect(host.querySelectorAll('.map-room')).toHaveLength(40);
  await click(host.querySelector('[aria-label^="B1 ·"]'));
  expect(host.querySelector('.campus-viewer-header h2').textContent).toBe(B1_NAME);
  expect(host.querySelectorAll('.campus-floor-switch button')).toHaveLength(5);
  expect(host.querySelectorAll('path[fill-rule="evenodd"]')).toHaveLength(4);
  expect(apiRequest).not.toHaveBeenCalled();
  await click(button('Third floor'));
  expect(host.querySelectorAll('path[fill-rule="evenodd"]')).toHaveLength(1);
  await click(button('View posted plan'));
  expect(apiRequest).toHaveBeenLastCalledWith(expect.stringContaining('floor=3&reference=true'), 'test');
  await click(host.querySelector('[aria-label="Lecture Room 301, floor 3"]'));
  expect(host.querySelector('.campus-selected-space').textContent).toContain('Lecture Room 301');
  await click(button('Open room in routing model'));
  expect(host.querySelector('.selected-space').textContent).toContain('Lecture Room 301');
  await click(button('Back to campus map'));
  await click(button('Back to campus'));
  await click(host.querySelector('[aria-label^="B2 ·"]'));
  expect(host.querySelector('.campus-plan-unavailable').textContent).toContain('Floor plan pending');
});

test('a saved campus directory and its posted image are shown through the map', async () => {
  const outline = { ...nodes[0], id: 'N1', name: 'New building', floor: 1, valid: true, type: 'room',
    footprint: [[0, 0], [10, 0], [10, 8], [0, 8]] };
  apiRequest.mockResolvedValueOnce({ assetId: 'floor-asset', chunks: 1, contentType: 'image/png' })
    .mockResolvedValueOnce({ content: 'plan' });
  await render({ campusDirectory: { name: 'Saved campus', buildings: [outline] } });
  expect(host.querySelector('.campus-viewer-header h2').textContent).toBe('Saved campus');
  expect(host.querySelectorAll('.map-room')).toHaveLength(1);
  await click(host.querySelector('[aria-label^="N1 ·"]'));
  await click(button('Floor 8'));
  await click(button('View posted plan'));
  expect(host.querySelector('.reference-plan').getAttribute('src')).toBe('data:image/png;base64,plan');
});

test('CIT B11 opens its posted gym level as a selectable 3D reference', async () => {
  const directory = addCitGymReference('cit-university', citReferenceDirectory, []);
  expect(addCitGymReference('another-campus', citReferenceDirectory, [])).toBe(citReferenceDirectory);
  expect(directory.references.B1).toBe(citReferenceDirectory.references.B1);
  await render({ rawNodes: [], edges: [], campusDirectory: directory });
  await click(host.querySelector('[aria-label="B11 · School Gymnasium"]'));
  expect(host.querySelector('.campus-viewer-header h2').textContent).toBe('School Gymnasium');
  expect(host.querySelectorAll('.map-room')).toHaveLength(12);
  expect(button('3D view').getAttribute('aria-pressed')).toBe('true');
  await click(host.querySelector('[aria-label="Stage, floor 1"]'));
  expect(host.querySelector('.campus-selected-space').textContent).toContain('Stage');
  expect(button('Open routing model')).toBeUndefined();
});

test('an authorized user moves a checkpoint directly on the campus overview', async () => {
  const point = { id: 'EXIT-CAMPUS', name: 'Front gate checkpoint', checkpointOnly: true,
    campusPosition: { x: 44, y: 59 }, campusBuildings: [B1_NAME] };
  apiRequest.mockResolvedValue({ node: point });
  await render({ rawNodes: [...nodes, point], campusDirectory: true, canEditCheckpoints: true });
  expect(host.querySelector('.campus-road title').textContent).toBe('N. Bacalso Avenue');
  expect(host.querySelectorAll('.campus-path').length).toBeGreaterThan(1);
  const svg = host.querySelector('.scene-svg');
  await click(host.querySelector('[aria-label="Checkpoint: Front gate checkpoint"]'));
  expect(host.querySelector('.campus-selected-space').textContent).toContain(B1_NAME);
  await click(button('Edit checkpoints'));
  expect(host.querySelector('[aria-label="Campus checkpoint placement map"]')).toBe(svg);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await click(button('2D plan'));
  const marker = host.querySelector('.campus-checkpoint-marker');
  const transform = marker.getAttribute('transform');
  const [x, y] = transform.slice(10, -1).split(' ').map(Number);
  Object.assign(svg, {
    getScreenCTM: () => ({ inverse: () => ({}) }),
    createSVGPoint: () => ({ matrixTransform() { return { x: this.x, y: this.y }; } }),
  });
  await act(async () => svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x + 20, clientY: y - 10 })));
  expect(marker.getAttribute('transform')).not.toBe(transform);
  await click(button('Save checkpoint'));
  const [route, token, options] = apiRequest.mock.calls[0];
  expect([route, token, options.method]).toEqual(['/nav/assembly/EXIT-CAMPUS', 'test', 'PUT']);
  const body = JSON.parse(options.body);
  expect(body.campusPosition.x).toBeGreaterThan(44);
  expect(body.campusPosition.y).toBeLessThan(59);
  expect(body.campusBuildings).toEqual([B1_NAME]);
  expect(host.querySelector('.campus-checkpoint-form')).toBeNull();
  await click(host.querySelector('[aria-label^="B1 ·"]'));
  expect(button('Edit checkpoints')).toBeUndefined();
  expect(host.querySelector('.campus-checkpoint-marker')).toBeNull();
  expect(host.querySelector('.campus-road')).toBeNull();
});

test('checkpoint deletion asks for confirmation and clears the pin after refreshing the map', async () => {
  const point = { id: 'EXIT-TEST', name: 'Test checkpoint', checkpointOnly: true, campusPosition: { x: 44, y: 59 } };
  const onRefresh = jest.fn(async () => root.render(<BuildingMap {...props} rawNodes={nodes} campusDirectory canEditCheckpoints onRefresh={onRefresh} />));
  apiRequest.mockResolvedValue({ removedId: point.id });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    await render({ rawNodes: [...nodes, point], campusDirectory: true, canEditCheckpoints: true, onRefresh });
    await click(host.querySelector('[aria-label="Checkpoint: Test checkpoint"]'));
    await click(button('Edit checkpoints'));
    await click(button('Delete checkpoint'));
    expect(apiRequest).not.toHaveBeenCalled();
    await click(button('Delete checkpoint'));
    expect(apiRequest).toHaveBeenCalledWith('/nav/assembly/EXIT-TEST', 'test', { method: 'DELETE' });
    expect(host.querySelector('[aria-label="Checkpoint: Test checkpoint"]')).toBeNull();
    expect(host.textContent).toContain('Test checkpoint was deleted from the campus map.');
  } finally { confirm.mockRestore(); }
});

test('an added eighth-floor room is selectable directly on the 3D map and exposes saved connections', async () => {
  await render(); expect(button('Floor 8')).toBeDefined();
  await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  expect(host.querySelector('.selected-space').textContent).toContain('New laboratory');
  expect(host.querySelector('.pathway-list').textContent).toContain('Upper stairs');
});

test('a campus route shows the saved checkpoint on the campus overview', async () => {
  const point = { id: 'EXIT-CAMPUS', name: 'Mapped campus checkpoint', checkpointOnly: true, campusPosition: { x: 44, y: 59 } };
  apiRequest.mockResolvedValue({ route: { path: nodes.slice(0, -1), destination: point.id, totalDistance: 10,
    campusHandoff: { exitConnection: 'EXIT-FIELD', checkpointId: point.id } } });
  await render({ rawNodes: [...nodes, point], campusDirectory: true });
  await click(button('Open saved routing model'));
  await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  await click(button('Find evacuation route'));
  expect(host.querySelector('.route-result').textContent).toContain(point.name);
  expect(host.querySelector('.route-destination').textContent).toBe('EXIT APPROACH');
  expect(host.querySelector('[aria-label="Assembly field, floor 1"]')).toBeNull();
  await click(button('Show checkpoint on campus map'));
  expect(host.querySelector('[aria-label="Checkpoint: Mapped campus checkpoint"]').getAttribute('aria-pressed')).toBe('true');
  await click(button('Back to indoor route'));
  expect(host.querySelector('.route-result').textContent).toContain(point.name);
});

test('a route is shown from the API then immediately removed after a blocked connection update', async () => {
  apiRequest.mockResolvedValue({ route: { path: nodes, totalDistance: 15, instructions: [{ text: 'Take the stairs to the assembly field.' }] } });
  await render(); await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  await click(button('Find evacuation route'));
  expect(host.querySelector('.route-result').textContent).toContain('Assembly field');
  expect(host.querySelectorAll('.route-line')).toHaveLength(2);
  apiRequest.mockRejectedValue(new Error('No unblocked route available.'));
  await render({ edges: [{ ...edges[0], isBlocked: true }, ...edges.slice(1)] });
  expect(host.querySelector('.route-result')).toBeNull(); expect(host.querySelectorAll('.route-line')).toHaveLength(0);
  expect(host.textContent).toContain('No unblocked route available.');
});

test('refreshing identical map data keeps the current route and avoids another request', async () => {
  apiRequest.mockResolvedValue({ route: { path: nodes, totalDistance: 15 } });
  await render();
  await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  await click(button('Find evacuation route'));
  await render({ loading: true, rawNodes: nodes.map(node => ({ ...node })), edges: edges.map(edge => ({ ...edge })) });
  expect(host.querySelector('.route-result')).not.toBeNull();
  expect(button('Finding route')).toBeUndefined();
  await render({ loading: false, rawNodes: nodes.map(node => ({ ...node })), edges: edges.map(edge => ({ ...edge })) });
  expect(apiRequest).toHaveBeenCalledTimes(1);
});

test('map editing is hidden from read-only users and a server error disables route guidance', async () => {
  await render({ canManage: false, error: 'Server unavailable' });
  expect(button('Edit map')).toBeUndefined();
  await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  expect(button('Find evacuation route').disabled).toBe(true);
  expect(button('Edit this space')).toBeUndefined();
});

test('a failed route request can be retried for the same selected room', async () => {
  apiRequest.mockRejectedValueOnce(new Error('Temporary connection failure.')).mockResolvedValueOnce({ route: { path: nodes, totalDistance: 15, instructions: [] } });
  await render(); await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  await click(button('Find evacuation route'));
  expect(host.textContent).toContain('Temporary connection failure.');
  await click(button('Find evacuation route'));
  expect(apiRequest).toHaveBeenCalledTimes(2); expect(host.querySelector('.route-result')).not.toBeNull();
});

test('admin can start a pathway from the selected room and see its existing links', async () => {
  await render();
  await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  await click(button('Add pathway'));
  const editor = host.querySelector('[role="dialog"]');
  const [from, to] = editor.querySelectorAll('select');
  expect(from.value).toBe('ROOM-801');
  expect(editor.textContent).toContain('Upper stairs · Available');
  expect([...to.options].map(option => option.value)).not.toContain('STAIR-8');
});

test('admin can assign a demo radio to a selected room without entering coordinates', async () => {
  apiRequest.mockResolvedValueOnce({ accessPoints: [] }).mockImplementationOnce(async (_path, _token, options) => ({
    accessPoint: { ...JSON.parse(options.body), floor: 8, building: 'New building', x: 5, y: 4 },
  }));
  await render();
  await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  await click(button('Edit this space'));
  await click(button('Wi-Fi positioning'));
  const editor = host.querySelector('[role="dialog"]');
  const field = label => [...editor.querySelectorAll('label')].find(element => element.textContent.startsWith(label)).querySelector('input, select');
  const change = (element, value) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  await act(async () => { change(field('Positioning mode'), 'demo'); });
  expect(field('Room for this router').value).toBe('ROOM-801');
  await act(async () => {
    change(field('Radio code'), 'DEMO-A');
    change(field('Wi-Fi BSSID'), '02:00:00:00:ab:01');
  });
  await click(button('Save Wi-Fi radio'));
  const [path, token, options] = apiRequest.mock.calls[1];
  expect(path).toBe('/nav/access-points/DEMO-A');
  expect(token).toBe('test');
  expect(JSON.parse(options.body)).toEqual({ id: 'DEMO-A', macAddress: '02:00:00:00:ab:01', ssid: '', demoRoomId: 'ROOM-801' });
  expect(editor.textContent).toContain('Radio assigned to New laboratory.');
});

test('a two-dimensional plan isolates a floor instead of overlaying different storeys', async () => {
  await render(); await click(button('Floor 8')); await click(button('2D plan'));
  expect(host.querySelector('.scene-context').textContent).toContain('Floor 8');
  expect(host.querySelectorAll('.map-room')).toHaveLength(2);
});

test('step-by-step guidance focuses the current floor and uses named stair transitions', async () => {
  apiRequest.mockResolvedValue({ route: { path: nodes, totalDistance: 20, instructions: [] } });
  await render(); await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  await click(button('Find evacuation route')); await click(button('Step-by-step directions'));
  expect(host.querySelector('.scene-context').textContent).toContain('Floor 8');
  expect(host.querySelector('.guidance-card').textContent).toContain('marked doorway');
  await click(button('Next direction'));
  expect(host.querySelector('.guidance-card').textContent).toContain('down to Floor 1');
  expect(host.querySelector('.stair-transition').textContent).toContain('Stairs to F1');
  await click(button('Next direction'));
  expect(host.querySelector('.scene-context').textContent).toContain('Floor 1');
});

test('a connected but physically sealed room shows a geometry warning instead of walking guidance', async () => {
  apiRequest.mockResolvedValue({ route: { path: nodes, totalDistance: 20, instructions: [] } });
  const wall = { id: 'ROOM-WALL', name: 'Intervening room', floor: 8, building: 'New building', xMin: 10, xMax: 11, yMin: 0, yMax: 8 };
  await render({ rawNodes: [...nodes, wall] }); await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  await click(button('Find evacuation route'));
  expect(host.querySelector('.route-result').textContent).toContain('Path needs review');
  expect(button('Step-by-step directions')).toBeUndefined();
  expect(host.querySelectorAll('.route-line')).toHaveLength(0);
});
