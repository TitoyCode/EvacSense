import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { apiRequest } from '../lib/api';
import BuildingSetup from './BuildingSetup';

jest.mock('../lib/api');

test('tracing a room and an assembly destination saves the floor image, doorway, and link together', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  document.body.append(host);
  const browserImage = global.Image;
  const browserCrypto = global.crypto;
  global.crypto = { randomUUID: () => 'fedcba98-7654-4abc-9123-abcdef012345' };
  global.Image = class {
    naturalWidth = 400;
    naturalHeight = 200;
    set src(input) { if (input) this.onload(); }
  };
  const onSaved = jest.fn();
  apiRequest.mockResolvedValue({ status: 'success' });
  const labelField = label => [...host.querySelectorAll('label')]
    .find(item => item.textContent.startsWith(label)).querySelector('input, select');
  const click = (element, x = 0, y = 0) => act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
  });
  const button = label => [...host.querySelectorAll('button')].find(item => item.textContent.includes(label));
  const change = (field, value) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });

  try {
    await act(async () => root.render(<BuildingSetup token="admin-token" onClose={jest.fn()} onSaved={onSaved} />));
    await change(labelField('Building name'), 'Library');
    const file = labelField('Plan image');
    const fileRead = new Promise(resolve => jest.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementationOnce(function () {
      Object.defineProperty(this, 'result', { value: 'data:image/png;base64,plan' });
      this.onload();
      resolve();
    }));
    Object.defineProperty(file, 'files', { value: [new File(['plan'], 'plan.png', { type: 'image/png' })] });
    await act(async () => { file.dispatchEvent(new Event('change', { bubbles: true })); await fileRead; });
    await click(button('Continue'));

    const canvas = host.querySelector('.setup-plan');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200 });
    await change(labelField('Space name'), 'Reading room');
    await click(canvas, 30, 40);
    await click(canvas, 110, 100);
    await click(canvas, 111, 60);
    await change(labelField('Space type'), 'EXIT');
    await change(labelField('Space name'), 'Assembly lawn');
    await click(canvas, 120, 40);
    await click(canvas, 150, 100);
    await click(button('Continue'));

    const from = labelField('From space');
    await change(from, from.options[1].value);
    const to = labelField('To space');
    await change(to, to.options[1].value);
    await click(button('Add pathway'));
    await click(button('Continue'));
    expect(host.textContent).toContain('Review 3D map');
    await click(button('Publish building and pathways'));

    const [url, token, options] = apiRequest.mock.calls[0];
    const data = JSON.parse(options.body);
    expect([url, token]).toEqual(['/nav/building-setup', 'admin-token']);
    expect(data.floors).toEqual([{ floor: 1, image: 'data:image/png;base64,plan' }]);
    expect(data.spaces[0]).toMatchObject({ name: 'Reading room', doorX: 275, doorY: 150, floor: 1 });
    expect(data.links).toEqual([{ fromNodeId: data.spaces[0].id, toNodeId: data.spaces[1].id, weight: 162.5 }]);
    expect(onSaved).toHaveBeenCalledWith('Library');
  } finally {
    jest.restoreAllMocks();
    global.Image = browserImage;
    global.crypto = browserCrypto;
    await act(async () => root.unmount());
    host.remove();
  }
});
