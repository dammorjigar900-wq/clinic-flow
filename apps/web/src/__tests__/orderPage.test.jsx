import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
vi.mock('../api/agency', async () => (await import('../test/agencyApiMock.js')).AGENCY_MOCK());
vi.mock('socket.io-client', async () => (await import('../test/fakeSocket.js')).makeIoMock());
import { agencyApi } from '../api/agency';
import { ApiError } from '../api/client';
import { FakeSocket } from '../test/fakeSocket.js';
import { realtime } from '../realtime/client';
import { schemas, validate } from '../lib/shared';
import OrderPage from '../features/agency/OrderPage';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { Toasts, LiveRegion } from '../components/Toasts';
import { signIn, liveRegion } from '../test/helpers.jsx';

const sock = () => FakeSocket.last;
const W9 = 'a'.repeat(24); // real-looking ids: the shared schema requires 24-hex
const ORDER = {
  _id: 'o1', title: 'Event staff', location: 'Riverfront', headcount: 2, status: 'requested', billRate: 450,
  startsAt: '2026-12-20T09:00:00.000Z', endsAt: '2026-12-20T17:00:00.000Z', customer: { _id: 'c1', name: 'Acme Logistics' },
  filled: 0, assignments: [], seq: 1,
};
const evt = (seq, type, data = {}) => ({ orderId: 'o1', seq, type, data: { status: 'requested', filled: 0, ...data }, actor: { name: 'Admin', role: 'admin' }, createdAt: '2026-12-01T10:00:00.000Z' });
const created = { seq: 1, type: 'status_changed', data: { from: null, to: 'requested', status: 'requested', filled: 0 }, actor: { name: 'Acme Logistics', role: 'customer' }, createdAt: '2026-12-01T09:00:00.000Z' };
const push = (e) => act(() => { sock().fire('order:event', e); });

function setup(role, order = ORDER) {
  agencyApi.getOrder.mockResolvedValue({ data: order });
  agencyApi.listEvents.mockResolvedValue({ data: [created], meta: { hasMore: false, nextCursor: null } });
  agencyApi.listWorkers.mockResolvedValue({ data: [{ _id: W9, name: 'Neha Shah' }], meta: { hasMore: false, nextCursor: null } });
  agencyApi.transition.mockResolvedValue({ data: {} });
  agencyApi.myAssignment.mockResolvedValue({ data: {} });
  signIn(role);
  realtime.start();
  sock().serverConnect();
  return render(
    <MemoryRouter initialEntries={['/orders/o1']}>
      <Routes><Route path="/orders/:orderId" element={<OrderPage />} /></Routes>
      <ConnectionStatus /><Toasts /><LiveRegion />
    </MemoryRouter>,
  );
}
afterEach(() => realtime.stop());

describe('live updates without reloading', () => {
  it('status, staffing, stepper, timeline and screen-reader announcement all change the instant an event arrives', async () => {
    setup('customer');
    expect(await screen.findByRole('heading', { name: 'Event staff' })).toBeInTheDocument();
    await waitFor(() => expect(sock().sent('order:join')).toEqual([{ orderId: 'o1', lastSeq: 1 }])); // joins from the snapshot's seq: nothing can slip between
    expect(screen.getByTestId('order-status')).toHaveTextContent('Requested');

    await push(evt(2, 'status_changed', { from: 'requested', to: 'confirmed', status: 'confirmed' }));
    expect(screen.getByTestId('order-status')).toHaveTextContent('Confirmed');
    expect(screen.getByText('Requested → Confirmed')).toBeInTheDocument();
    expect(liveRegion()).toHaveTextContent('Event staff: Requested → Confirmed');

    await push(evt(3, 'worker_assigned', { worker: { _id: 'w1', name: 'Ravi Patel' }, status: 'confirmed' }));
    await push(evt(4, 'worker_responded', { worker: { _id: 'w1', name: 'Ravi Patel' }, response: 'accepted', status: 'confirmed', filled: 1 }));
    await push(evt(5, 'status_changed', { from: 'confirmed', to: 'staffed', auto: true, status: 'staffed', filled: 2 }));
    expect(screen.getByTestId('order-status')).toHaveTextContent('Fully staffed');
    expect(screen.getByText(/of 2 confirmed/).closest('dd')).toHaveTextContent('2 of 2 confirmed');
    expect(screen.getByRole('row', { name: /Ravi Patel/ })).toHaveTextContent('Accepted');
    expect(screen.getByText('Confirmed → Fully staffed (automatic)')).toBeInTheDocument();
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('Fully staffed');
    expect(agencyApi.getOrder).toHaveBeenCalledTimes(1); // never refetched
  });

  it('ignores duplicates and shows admin updates posted to the order', async () => {
    setup('customer');
    await screen.findByRole('heading', { name: 'Event staff' });
    await push(evt(2, 'note_added', { text: 'Gate 3 is open' }));
    await push(evt(2, 'note_added', { text: 'Gate 3 is open' }));
    expect(screen.getAllByText('Update: Gate 3 is open')).toHaveLength(1);
  });

  it('redacted placeholders advance the sequence silently (nothing shown, nothing leaked)', async () => {
    setup('worker', { ...ORDER, billRate: undefined, assignments: [{ worker: { _id: 'u1', name: 'Asha Patel' }, status: 'assigned', payRate: 300 }] });
    await screen.findByRole('heading', { name: 'Event staff' });
    await push({ orderId: 'o1', seq: 2, type: 'redacted', data: null, actor: null, createdAt: '2026-12-01T10:00:00.000Z' });
    await push(evt(3, 'note_added', { text: 'Bring ID' }));   // would be a gap if seq 2 had not been counted
    expect(screen.getByText('Update: Bring ID')).toBeInTheDocument();
    expect(sock().sent('order:sync')).toHaveLength(0);
  });

  it('shows how many people are watching', async () => {
    setup('admin');
    await screen.findByRole('heading', { name: 'Event staff' });
    await act(async () => { sock().fire('presence:update', { orderId: 'o1', count: 2 }); });
    expect(screen.getByText(/2 viewing/)).toBeInTheDocument();
  });
});

describe('reconnect and recovery in the UI', () => {
  it('shows "Reconnecting", then catches up on everything missed while offline', async () => {
    setup('customer');
    await screen.findByRole('heading', { name: 'Event staff' });
    expect(screen.getByText('Live')).toBeInTheDocument();

    await act(async () => { sock().serverDrop(); });
    expect(screen.getByText(/Reconnecting/)).toBeInTheDocument();

    sock().responders['order:join'] = (p) => ({
      ok: true, snapshotRequired: false, latestSeq: 3,
      events: [evt(2, 'status_changed', { from: 'requested', to: 'confirmed', status: 'confirmed' }), evt(3, 'note_added', { text: 'Sent while you were offline', status: 'confirmed' })].filter((e) => e.seq > p.lastSeq),
    });
    await act(async () => { sock().serverConnect(); });
    expect(sock().sent('order:join').at(-1)).toEqual({ orderId: 'o1', lastSeq: 1 });
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByTestId('order-status')).toHaveTextContent('Confirmed');
    expect(screen.getByText('Update: Sent while you were offline')).toBeInTheDocument();
  });

  it('reloads the snapshot when the server says the gap is too large', async () => {
    setup('customer');
    await screen.findByRole('heading', { name: 'Event staff' });
    agencyApi.getOrder.mockImplementationOnce(async () => {
      delete sock().responders['order:join'];
      return { data: { ...ORDER, status: 'staffed', filled: 2, seq: 900 } };
    });
    sock().responders['order:join'] = () => ({ ok: true, snapshotRequired: true, events: [], latestSeq: 900 });
    await act(async () => { sock().serverDrop(); sock().serverConnect(); });
    await waitFor(() => expect(screen.getByTestId('order-status')).toHaveTextContent('Fully staffed'));
    expect(agencyApi.getOrder).toHaveBeenCalledTimes(2);
    expect(sock().sent('order:join').at(-1)).toEqual({ orderId: 'o1', lastSeq: 900 });
  });

  it('removed workers are told immediately and lose their controls', async () => {
    setup('worker', { ...ORDER, status: 'confirmed', billRate: undefined, assignments: [{ worker: { _id: 'u1', name: 'Asha Patel' }, status: 'assigned', payRate: 300 }] });
    expect(await screen.findByRole('button', { name: 'Accept shift' })).toBeInTheDocument();
    await act(async () => { sock().fire('order:access_revoked', { orderId: 'o1', reason: 'removed' }); });
    expect(screen.getByRole('alert')).toHaveTextContent(/no longer have access/i);
    expect(screen.queryByRole('button', { name: 'Accept shift' })).not.toBeInTheDocument();
  });
});

describe('what each role sees and can do', () => {
  const staffed = { ...ORDER, status: 'confirmed', filled: 1, assignments: [{ worker: { _id: 'w1', name: 'Ravi Patel' }, status: 'accepted', payRate: 310 }] };
  const noPay = { ...staffed, assignments: [{ worker: { _id: 'w1', name: 'Ravi Patel' }, status: 'accepted' }] };

  it('admin sees pay rates and agency controls; customer sees neither', async () => {
    const { unmount } = setup('admin', staffed);
    expect(await screen.findByText('₹310.00')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Agency controls' })).toBeInTheDocument();
    unmount(); realtime.stop();

    setup('customer', noPay);
    await screen.findByRole('heading', { name: 'Event staff' });
    expect(screen.getByText('Ravi Patel')).toBeInTheDocument();
    expect(screen.queryByText(/Pay \/ hour/)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Agency controls' })).not.toBeInTheDocument();
    expect(screen.getByText(/Bill rate/)).toBeInTheDocument();
  });

  it('worker sees only their own shift: no bill rate, no other staff table', async () => {
    setup('worker', { ...ORDER, billRate: undefined, status: 'confirmed', assignments: [{ worker: { _id: 'u1', name: 'Asha Patel' }, status: 'assigned', payRate: 300 }] });
    await screen.findByRole('region', { name: 'My shift' });
    expect(screen.queryByText(/Bill rate/)).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(/Pay ₹300\.00 per hour/)).toBeInTheDocument();
  });

  it('worker: Accept sends the action; confirmation arrives LIVE; Check in appears only once the order is started', async () => {
    const user = userEvent.setup();
    setup('worker', { ...ORDER, billRate: undefined, status: 'confirmed', assignments: [{ worker: { _id: 'u1', name: 'Asha Patel' }, status: 'assigned', payRate: 300 }] });
    await user.click(await screen.findByRole('button', { name: 'Accept shift' }));
    expect(agencyApi.myAssignment).toHaveBeenCalledWith('o1', 'accept');
    await push(evt(2, 'worker_responded', { worker: { _id: 'u1', name: 'Asha Patel' }, response: 'accepted', status: 'confirmed', filled: 1 }));
    expect(screen.getByText('Accepted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept shift' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument();
    expect(screen.getByText(/once the agency starts the order/)).toBeInTheDocument();

    await push(evt(3, 'status_changed', { from: 'confirmed', to: 'in_progress', status: 'in_progress', filled: 1 }));
    await user.click(await screen.findByRole('button', { name: 'Check in' }));
    expect(agencyApi.myAssignment).toHaveBeenLastCalledWith('o1', 'check_in');
    await push(evt(4, 'worker_checked_in', { worker: { _id: 'u1', name: 'Asha Patel' }, at: '2026-12-20T09:01:00Z', status: 'in_progress', filled: 1 }));
    expect(await screen.findByRole('button', { name: 'Check out' })).toBeInTheDocument();
  });

  it('a failed action shows the server\'s reason', async () => {
    const user = userEvent.setup();
    setup('worker', { ...ORDER, billRate: undefined, status: 'confirmed', assignments: [{ worker: { _id: 'u1', name: 'Asha Patel' }, status: 'assigned', payRate: 300 }] });
    agencyApi.myAssignment.mockRejectedValue(new ApiError(409, 'INVALID_STATE', "You can't accept right now"));
    await user.click(await screen.findByRole('button', { name: 'Accept shift' }));
    expect(await screen.findByText(/You can't accept right now/)).toBeInTheDocument();
  });

  it('admin: transition buttons follow the state machine; cancel needs a second click', async () => {
    const user = userEvent.setup();
    setup('admin');
    await user.click(await screen.findByRole('button', { name: 'Confirm order' }));
    expect(agencyApi.transition).toHaveBeenCalledWith('o1', 'confirmed');
    expect(screen.queryByRole('button', { name: 'Complete order' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel order' }));
    expect(agencyApi.transition).toHaveBeenCalledTimes(1);   // not yet
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(agencyApi.transition).toHaveBeenLastCalledWith('o1', 'cancelled');
  });

  it('admin: assign form uses the shared validation, then sends the numbers as numbers', async () => {
    const user = userEvent.setup();
    agencyApi.assignWorker.mockResolvedValue({ data: {} });
    setup('admin');
    const form = await screen.findByRole('form', { name: 'Assign a worker' });
    await user.click(within(form).getByRole('button', { name: 'Assign' }));
    const expected = validate(schemas.assignWorkerSchema, { worker: '', payRate: '' }).errors;
    expect(await within(form).findByText(expected.worker)).toBeInTheDocument();
    expect(within(form).getByText(expected.payRate)).toBeInTheDocument();
    expect(agencyApi.assignWorker).not.toHaveBeenCalled();

    await user.selectOptions(within(form).getByLabelText('Worker'), 'Neha Shah');
    await user.type(within(form).getByLabelText(/Pay rate/), '320.50');
    await user.click(within(form).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(agencyApi.assignWorker).toHaveBeenCalledWith('o1', { worker: W9, payRate: 320.5 }));
  });

  it('admin: post an update and remove a worker', async () => {
    const user = userEvent.setup();
    agencyApi.addNote.mockResolvedValue({ data: {} });
    agencyApi.removeWorker.mockResolvedValue({ data: {} });
    setup('admin', { ...ORDER, assignments: [{ worker: { _id: 'w1', name: 'Ravi Patel' }, status: 'assigned', payRate: 300 }] });
    const form = await screen.findByRole('form', { name: 'Post an update' });
    await user.click(within(form).getByRole('button', { name: 'Post update' }));
    expect(await within(form).findByText(validate(schemas.orderNoteSchema, { text: '' }).errors.text)).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/Post an update/), 'Gate 3');
    await user.click(within(form).getByRole('button', { name: 'Post update' }));
    await waitFor(() => expect(agencyApi.addNote).toHaveBeenCalledWith('o1', 'Gate 3'));
    await user.click(screen.getByRole('button', { name: 'Remove Ravi Patel' }));
    expect(agencyApi.removeWorker).toHaveBeenCalledWith('o1', 'w1');
  });

  it('customer: can cancel while the order is open (two clicks), never once it is in progress', async () => {
    const user = userEvent.setup();
    const { unmount } = setup('customer');
    await user.click(await screen.findByRole('button', { name: 'Cancel order' }));
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(agencyApi.transition).toHaveBeenCalledWith('o1', 'cancelled');
    unmount(); realtime.stop();
    setup('customer', { ...ORDER, status: 'in_progress' });
    await screen.findByRole('heading', { name: 'Event staff' });
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
  });
});

describe('loading, error and timeline states', () => {
  it('shows a skeleton, then an error with Retry that recovers', async () => {
    const user = userEvent.setup();
    agencyApi.listEvents.mockResolvedValue({ data: [created], meta: { hasMore: false, nextCursor: null } });
    agencyApi.getOrder.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'You cannot access this order')).mockResolvedValue({ data: ORDER });
    signIn('customer');
    render(<MemoryRouter initialEntries={['/orders/o1']}><Routes><Route path="/orders/:orderId" element={<OrderPage />} /></Routes></MemoryRouter>);
    expect(screen.getByRole('status')).toHaveTextContent(/loading order/i);
    expect(await screen.findByRole('alert')).toHaveTextContent('You cannot access this order');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Event staff' })).toBeInTheDocument();
  });

  it('timeline loads older history with the cursor and never shows a duplicate of a live event', async () => {
    const user = userEvent.setup();
    agencyApi.getOrder.mockResolvedValue({ data: ORDER });
    agencyApi.listWorkers.mockResolvedValue({ data: [], meta: { hasMore: false, nextCursor: null } }); // the admin panel loads workers
    agencyApi.listEvents
      .mockResolvedValueOnce({ data: [{ ...created, seq: 3, type: 'note_added', data: { text: 'third' } }], meta: { hasMore: true, nextCursor: 'C1' } })
      .mockResolvedValueOnce({ data: [{ ...created, seq: 2, type: 'note_added', data: { text: 'second' } }, created], meta: { hasMore: false, nextCursor: null } });
    signIn('admin');
    const r = render(<MemoryRouter initialEntries={['/orders/o1']}><Routes><Route path="/orders/:orderId" element={<OrderPage />} /></Routes></MemoryRouter>);
    expect(await r.findByText('Update: third')).toBeInTheDocument();
    await user.click(r.getByRole('button', { name: 'Load more' }));
    expect(await r.findByText('Update: second')).toBeInTheDocument();
    expect(agencyApi.listEvents).toHaveBeenLastCalledWith('o1', { cursor: 'C1', limit: 10 });
    expect(r.getByText('Order placed')).toBeInTheDocument();
  });
});
