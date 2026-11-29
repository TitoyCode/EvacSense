import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import MobileMap from './MobileMap';
const nodes = [
  { id: 'ROOM-801', name: 'New laboratory', floor: 8, building: 'New building', xMin: 0, xMax: 10, yMin: 0, yMax: 8 },
  { id: 'STAIR-8', name: 'Upper stairs', floor: 8, building: 'New building', xMin: 10, xMax: 14, yMin: 0, yMax: 8 },
  { id: 'STAIR-1', name: 'Ground stairs', floor: 1, building: 'New building', xMin: 10, xMax: 14, yMin: 0, yMax: 8 },
  { id: 'EXIT-FIELD', name: 'Assembly field', floor: 1, building: 'Campus', xMin: -20, xMax: -10, yMin: 0, yMax: 8 },
];
const edges = nodes.slice(1).map((n, i) => ({ id: i, fromNodeId: nodes[i].id, toNodeId: n.id, isBlocked: false }));
const location = { roomId: 'ROOM-801', x: 5, y: 4, floor: 8, building: 'New building' };
const data = { nodes, edges, loading: false, locationState: 'tracking', location, route: { path: nodes, totalDistance: 20 } };
let host, root;
const receive = async value => act(async () => { window.receiveMap(value); });
beforeEach(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true; window.MapBridge = { ready: jest.fn(), refresh: jest.fn(), enableLocation: jest.fn() };
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root.render(<MobileMap />));
});
afterEach(() => { act(() => root.unmount()); host.remove(); delete window.MapBridge; });

test('waits for detection without a student location input or invented position', async () => {
  await receive({ nodes, edges, loading: false, locationState: 'unavailable' });
  expect(window.MapBridge.ready).toHaveBeenCalledTimes(1);
  expect(host.querySelector('select')).toBeNull(); expect(host.querySelector('.user-position')).toBeNull();
  expect(host.textContent).toContain('Waiting for your location');
  expect(host.querySelectorAll('.route-line')).toHaveLength(0);
});
test('automatically traces the measured position and changes guidance and floor as the student moves', async () => {
  await receive({ ...data, location: { ...location, method: 'wifi-floor-anchor' } });
  expect(host.querySelector('.mobile-location-card').textContent).toContain('Closest mapped room');
  expect(host.querySelector('.mobile-live-instruction').textContent).toContain('Leave New laboratory');
  expect(host.querySelector('.mobile-route-directions li').textContent).toContain('Leave New laboratory');
  expect(host.querySelector('.user-position')).not.toBeNull();
  expect(host.querySelector('.route-start')).toBeNull();
  expect(host.querySelector('.mobile-floors .active').textContent).toBe('Floor 8');
  expect([...host.querySelectorAll('button')].some(b => /Start walking|Next|Finish/.test(b.textContent))).toBe(false);
  await receive({ ...data, location: { ...location, roomId: 'STAIR-1', x: 12, floor: 1 }, route: { path: nodes.slice(2), totalDistance: 5 } });
  expect(host.querySelector('.mobile-live-instruction').textContent).toContain('Assembly field');
  expect(host.querySelector('.mobile-floors .active').textContent).toBe('Floor 1');
  expect(host.querySelectorAll('.route-line').length).toBeGreaterThan(0);
});
test('labels a two-router reading as a room estimate', async () => {
  await receive({ ...data, location: { ...location, method: 'wifi-room-demo' } });
  expect(host.querySelector('.mobile-location-card').textContent).toContain('Two-router demo · Estimated room center');
});

test('shows a registered floor on the campus map while its indoor plan is pending', async () => {
  const workshop = { ...nodes[0], id: 'B11', name: 'School Gymnasium', floor: 1, type: 'room', valid: true };
  await receive({ ...data, route: null, location: { method: 'wifi-building-floor', name: workshop.name,
    building: workshop.name, floor: 3 }, campusDirectory: { name: 'CIT', buildings: [workshop] } });
  expect(host.querySelector('.mobile-location-card').textContent).toContain('School Gymnasium');
  expect(host.querySelector('.mobile-location-card').textContent).toContain('Floor 3');
  expect(host.querySelector('.user-position')).not.toBeNull();
  expect(host.querySelectorAll('.route-line')).toHaveLength(0);
});
test('shows the campus checkpoint and treats the last indoor step as an exit approach', async () => {
  const checkpoint = { id: 'EXIT-CAMPUS', name: 'Outdoor courtyard', campusPosition: { x: 44, y: 59 },
    campusGuides: { 'New building': [[43, 50], [44, 53]] } };
  const campusRoute = {
    path: nodes.slice(2, 3), totalDistance: 0, campusHandoff: { exitConnection: 'EXIT-FIELD', checkpointId: checkpoint.id },
  };
  jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  try {
    await receive({ ...data, nodes: [...nodes, checkpoint], citDirectory: true,
      location: { ...location, roomId: 'STAIR-1', x: 12, floor: 1 }, route: campusRoute });
    expect(host.querySelector('.mobile-live-instruction').textContent).toContain('EXIT APPROACH');
    expect(host.textContent).not.toContain('ASSEMBLY AREA REACHED');
    const open = [...host.querySelectorAll('button')].find(button => button.textContent.includes('Show checkpoint on campus map'));
    await act(async () => open.click());
    expect(host.querySelector('[aria-label="Checkpoint: Outdoor courtyard"]').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('.campus-outdoor-guide')).not.toBeNull();
    expect(host.textContent).not.toContain('Check in here');
    window.MapBridge.checkIn = jest.fn();
    await receive({ ...data, nodes: [...nodes, checkpoint], citDirectory: true,
      checkpointArrival: { id: checkpoint.id, requested: false, confirmed: false }, locationState: 'checkpoint', route: null });
    expect(host.querySelector('.checkpoint-user-position')).not.toBeNull();
    const checkIn = [...host.querySelectorAll('button')].find(button => button.textContent.includes('Check in here'));
    await act(async () => checkIn.click());
    expect(window.MapBridge.checkIn).toHaveBeenCalledTimes(1);
  } finally { window.scrollTo.mockRestore(); }
});
test('blocked paths and stale location updates pause guidance and remove the live position', async () => {
  await receive(data); expect(host.querySelector('.mobile-live-instruction')).not.toBeNull();
  await receive({ ...data, edges: edges.map(e => ({ ...e, isBlocked: true })) });
  expect(host.querySelectorAll('.route-line')).toHaveLength(0);
  expect(host.querySelector('.mobile-live-instruction')).toBeNull();
  await receive({ ...data, locationState: 'stale', locationMessage: 'Signal lost.' });
  expect(host.querySelector('.user-position')).toBeNull(); expect(host.querySelector('.mobile-live-instruction')).toBeNull();
});
