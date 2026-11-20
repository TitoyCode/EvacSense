import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import BuildingMap from './BuildingMap';
import { apiRequest } from '../lib/api';
import { B1_NAME } from '../lib/citCampus';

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

test('an added eighth-floor room is selectable directly on the 3D map and exposes saved connections', async () => {
  await render(); expect(button('Floor 8')).toBeDefined();
  await click(host.querySelector('[aria-label="New laboratory, floor 8"]'));
  expect(host.querySelector('.selected-space').textContent).toContain('New laboratory');
  expect(host.querySelector('.pathway-list').textContent).toContain('Upper stairs');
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
