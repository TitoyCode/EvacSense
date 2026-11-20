import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { apiRequest } from '../lib/api';
import ManualPeoplePanel from './ManualPeoplePanel';

jest.mock('../lib/api');

test.each([false, true])('roster updates immediately after add and remove (manages admins: %s)', async canManageAdmins => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const user = { id: 'TEST-123', name: 'Test Student', email: 'test@campus.test', role: 'Student', status: 'active', passwordReady: true };
  apiRequest.mockReset()
    .mockResolvedValueOnce({ users: [] })
    .mockResolvedValueOnce({ user, password: 'test-password' })
    .mockResolvedValueOnce({ removedId: user.id });
  const button = (scope, name) => [...scope.querySelectorAll('button')].find(item => item.textContent === name);
  try {
    await act(async () => root.render(<ManualPeoplePanel token="test-session" canManageAdmins={canManageAdmins} />));
    await act(async () => button(host, 'Add person').click());
    const form = host.querySelector('form');
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      form.querySelectorAll('input').forEach((input, index) => {
        setValue.call(input, [user.id, user.name, user.email][index]);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
    await act(async () => button(form, 'Add person').click());
    expect(host.querySelector('tbody').textContent).toContain(user.name);
    expect(apiRequest).toHaveBeenLastCalledWith('/users', 'test-session', {
      method: 'POST', body: JSON.stringify({ id: user.id, name: user.name, email: user.email, role: user.role }),
    });
    await act(async () => button(host.querySelector('tbody'), 'Remove person').click());
    await act(async () => button(host.querySelector('[role=dialog]'), 'Remove person').click());
    expect(host.querySelector('tbody').textContent).not.toContain(user.name);
    expect(apiRequest).toHaveBeenLastCalledWith('/users/TEST-123', 'test-session', { method: 'DELETE' });
    expect(apiRequest).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
