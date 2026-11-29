import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import FloorWifiSetup from './FloorWifiSetup';
import { apiRequest } from '../lib/api';
import { citReferenceDirectory } from '../lib/citCampus';

jest.mock('../lib/api', () => ({ apiRequest: jest.fn() }));

test('selects a floor and room and saves its map coordinates without asking the admin for X/Y', async () => {
  const nodes = [1, 2, 3, 4].map(floor => ({
    id: `ROOM-${floor}01`, name: `Lab ${floor}01`, floor, building: 'B1',
    xMin: 4, xMax: 18, yMin: 8, yMax: 12,
  }));
  let accessPoints = [];
  apiRequest.mockImplementation(async (path, token, options) => {
    if (!options?.method) return { accessPoints };
    const { building, floor, x, y, macAddress, moveFromId } = JSON.parse(options.body);
    accessPoints = accessPoints.filter(radio => radio.id !== moveFromId && radio.floor !== floor);
    if (options.method === 'PUT') {
      accessPoints.push({ id: `WIFI-${floor}`, floorWifi: true, building, floor, x, y, macAddress: macAddress.toLowerCase() });
    }
    return { accessPoints };
  });
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const button = text => [...host.querySelectorAll('button')].find(element => element.textContent.includes(text));
  const selectRouter = async floor => {
    const location = host.querySelector('select[aria-label="Pick a room for the router"]');
    await act(async () => {
      const input = host.querySelector('input[placeholder="AA:BB:CC:DD:EE:FF"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '02:12:34:56:78:90');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      location.value = `ROOM-${floor}01`;
      location.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);

  try {
    await act(async () => root.render(<FloorWifiSetup token="admin-session" nodes={nodes} />));
    expect(host.querySelector('.floor-wifi-levels').textContent.match(/Needs router/g)).toHaveLength(4);
    await act(async () => button('Floor 2').click());
    await selectRouter(2);
    expect(host.querySelector('[aria-label="Wi-Fi router"]')).not.toBeNull();
    await act(async () => button('Save floor router').click());
    expect(apiRequest).toHaveBeenLastCalledWith('/nav/floor-wifi', 'admin-session', {
      method: 'PUT',
      body: JSON.stringify({ building: 'B1', floor: 2, expectedBssid: null, x: 11, y: 10, macAddress: '02:12:34:56:78:90' }),
    });
    expect(button('Floor 2').textContent).toContain('Router assigned');
    await act(async () => button('Floor 3').click());
    await selectRouter(3);
    expect(host.textContent).toContain('This router is assigned to B1 · Floor 2');
    await act(async () => button('Move router here').click());
    expect(button('Floor 2').textContent).toContain('Needs router');
    expect(button('Floor 3').textContent).toContain('Router assigned');
    await act(async () => button('Remove router').click());
    expect(button('Floor 3').textContent).toContain('Needs router');
    expect(host.querySelector('input[placeholder="AA:BB:CC:DD:EE:FF"]').value).toBe('');
  } finally {
    confirm.mockRestore();
    await act(async () => root.unmount());
    host.remove();
  }
});

test('assigns a directory building before its plan and saves a separate check-in router', async () => {
  let accessPoints = [];
  let checkpoints = [
    { id: 'EXIT-FIELD', name: 'CIT Field', campusPosition: { x: 24, y: 15 } },
    { id: 'EXIT-TEST', name: 'Test checkpoint', campusPosition: { x: 26, y: 20 } },
  ];
  apiRequest.mockImplementation(async (path, token, options) => {
    if (options?.method === 'PUT') {
      const data = JSON.parse(options.body);
      if (data.checkpointId) checkpoints = checkpoints.map(point => point.id === data.checkpointId
        ? { ...point, checkpointWifi: { bssid: data.macAddress, minimumRssi: data.minimumRssi } } : point);
      else accessPoints = [{ ...data, id: 'GYM-FLOOR', floorWifi: true }];
    }
    return { accessPoints, checkpoints, campusDirectory: citReferenceDirectory };
  });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const button = text => [...host.querySelectorAll('button')].find(element => element.textContent.includes(text));
  const enter = async (selector, value) => act(async () => {
    const input = host.querySelector(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  try {
    await act(async () => root.render(<FloorWifiSetup token="admin-session" nodes={[]} />));
    expect(host.querySelectorAll('[aria-labelledby="wifi-building-list"] button')).toHaveLength(40);
    expect(host.querySelectorAll('[aria-labelledby="wifi-checkin-list"] li')).toHaveLength(2);
    expect(button('Test checkpoint')).toBeDefined();
    await act(async () => button('B11 · School Gymnasium').click());
    await enter('input[type="number"]', '3');
    await act(async () => button('Add floor').click());
    await enter('input[placeholder="AA:BB:CC:DD:EE:FF"]', '02:12:34:56:78:91');
    await act(async () => button('Save floor router').click());
    expect(accessPoints[0]).toMatchObject({ building: 'School Gymnasium', floor: 3, x: null, y: null });
    await act(async () => button('CIT Field').click());
    expect(host.querySelector('[aria-label="Checkpoint: CIT Field"]')).not.toBeNull();
    await enter('input[placeholder="AA:BB:CC:DD:EE:FF"]', '02:12:34:56:78:92');
    await act(async () => button('Save checkpoint router').click());
    expect(checkpoints[0].checkpointWifi).toEqual({ bssid: '02:12:34:56:78:92', minimumRssi: -60 });
    expect(button('CIT Field').textContent).toContain('Router assigned');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
