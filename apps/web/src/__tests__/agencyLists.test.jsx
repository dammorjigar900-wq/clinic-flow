import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, act, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
vi.mock('../api/agency', async () => (await import('../test/agencyApiMock.js')).AGENCY_MOCK());
vi.mock('../api/kanban', async () => (await import('../test/apiMock.js')).API_MOCK());
vi.mock('socket.io-client', async () => (await import('../test/fakeSocket.js')).makeIoMock());
import { agencyApi } from '../api/agency';
import { ApiError } from '../api/client';
import { FakeSocket } from '../test/fakeSocket.js';
import { realtime } from '../realtime/client';
import { schemas, validate } from '../lib/shared';
import App from '../App';
import OrdersPage from '../features/agency/OrdersPage';
import ReportsPage from '../features/agency/ReportsPage';
import { Toasts, LiveRegion } from '../components/Toasts';
import { BroadcastBanner } from '../components/BroadcastBanner';
import { signIn, liveRegion } from '../test/helpers.jsx';

const sock = () => FakeSocket.last;
const page = (data, meta = {}) => ({ data, meta: { hasMore: false, nextCursor: null, ...meta } });
const row = (id, title, status = 'requested', extra = {}) => ({ _id: id, title, status, location: 'Sanand', headcount: 3, filled: 0, startsAt: '2026-12-20T09:00:00Z', customer: { _id: 'c1', name: 'Acme Logistics' }, ...extra });
afterEach(() => realtime.stop());

function renderOrders(role) {
  signIn(role);
  realtime.start();
  sock().serverConnect();
  return render(<MemoryRouter initialEntries={['/orders']}><Routes><Route path="/orders" element={<OrdersPage />} /></Routes><Toasts /><LiveRegion /></MemoryRouter>);
}

describe('orders list', () => {
  it('lists orders (admin sees the customer) and rows change live when the server pushes a summary', async () => {
    agencyApi.listOrders.mockResolvedValue(page([row('o1', 'Loaders'), row('o2', 'Ushers', 'confirmed')]));
    renderOrders('admin');
    const r1 = await screen.findByRole('link', { name: /Loaders/ });
    expect(r1).toHaveTextContent('Acme Logistics');
    expect(r1).toHaveTextContent('Requested');

    await act(async () => { sock().fire('order:summary', { orderId: 'o1', title: 'Loaders', status: 'staffed', filled: 3, headcount: 3 }); });
    expect(screen.getByRole('link', { name: /Loaders/ })).toHaveTextContent('Fully staffed');
    expect(screen.getByRole('link', { name: /Loaders/ })).toHaveTextContent('3/3 filled');
    expect(agencyApi.listOrders).toHaveBeenCalledTimes(1); // patched in place, no refetch
  });

  it('an order the list has not seen (a customer just placed it) reloads the first page; removal drops the row', async () => {
    agencyApi.listOrders.mockResolvedValueOnce(page([row('o1', 'Loaders')])).mockResolvedValue(page([row('o9', 'Brand new order'), row('o1', 'Loaders')]));
    renderOrders('admin');
    await screen.findByRole('link', { name: /Loaders/ });
    await act(async () => { sock().fire('order:summary', { orderId: 'o9', title: 'Brand new order', status: 'requested', filled: 0, headcount: 2 }); });
    expect(await screen.findByRole('link', { name: /Brand new order/ })).toBeInTheDocument();
    expect(agencyApi.listOrders).toHaveBeenCalledTimes(2);
    await act(async () => { sock().fire('order:summary', { orderId: 'o1', removed: true, status: 'requested', filled: 0, headcount: 1, title: 'x' }); });
    expect(screen.queryByRole('link', { name: /Loaders/ })).not.toBeInTheDocument();
  });

  it('cursor pagination: "Load more" fetches the next page; the status filter refetches', async () => {
    const user = userEvent.setup();
    agencyApi.listOrders
      .mockResolvedValueOnce(page([row('o1', 'First')], { hasMore: true, nextCursor: 'CUR' }))
      .mockResolvedValueOnce(page([row('o2', 'Second')]))
      .mockResolvedValue(page([]));
    renderOrders('admin');
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: /Second/ })).toBeInTheDocument();
    expect(agencyApi.listOrders).toHaveBeenLastCalledWith({ cursor: 'CUR', limit: 10, status: '' });
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'Completed');
    await waitFor(() => expect(agencyApi.listOrders).toHaveBeenLastCalledWith({ cursor: undefined, limit: 10, status: 'completed' }));
    expect(await screen.findByText('No orders yet')).toBeInTheDocument();
  });

  it('shows a role-specific empty state and an error with Retry', async () => {
    const user = userEvent.setup();
    agencyApi.listOrders.mockResolvedValue(page([]));
    const { unmount } = renderOrders('worker');
    expect(await screen.findByText(/assigned to will appear here instantly/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'My shifts' })).toBeInTheDocument();
    unmount(); realtime.stop();

    agencyApi.listOrders.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Cannot reach the server.')).mockResolvedValue(page([row('o1', 'Loaders')]));
    renderOrders('customer');
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot reach the server/i);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: /Loaders/ })).toBeInTheDocument();
  });

  it('customer: placing an order validates with the shared schema and posts normalised numbers and ISO dates', async () => {
    const user = userEvent.setup();
    agencyApi.listOrders.mockResolvedValue(page([]));
    agencyApi.createOrder.mockResolvedValue({ data: {} });
    renderOrders('customer');
    await user.click(await screen.findByRole('button', { name: '+ New order' }));
    const dialog = screen.getByRole('dialog', { name: 'New staffing order' });
    await user.click(within(dialog).getByRole('button', { name: 'Place order' }));
    const expected = validate(schemas.orderCreateSchema, { title: '', location: '', headcount: '', billRate: '', startsAt: '', endsAt: '', description: '' }).errors;
    for (const msg of Object.values(expected)) expect(await within(dialog).findByText(msg)).toBeInTheDocument();
    expect(agencyApi.createOrder).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('What do you need?'), 'Loaders');
    await user.type(within(dialog).getByLabelText('Location'), 'Sanand');
    await user.type(within(dialog).getByLabelText('Headcount'), '5');
    await user.type(within(dialog).getByLabelText(/Bill rate/), '450.5');
    fireEvent.change(within(dialog).getByLabelText('Start'), { target: { value: '2026-12-20T09:00' } });
    fireEvent.change(within(dialog).getByLabelText('End'), { target: { value: '2026-12-20T08:00' } });
    await user.click(within(dialog).getByRole('button', { name: 'Place order' }));
    expect(await within(dialog).findByText('End must be after the start')).toBeInTheDocument(); // cross-field rule, same text as the server
    fireEvent.change(within(dialog).getByLabelText('End'), { target: { value: '2026-12-20T17:00' } });
    await user.click(within(dialog).getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(agencyApi.createOrder).toHaveBeenCalledWith({
      title: 'Loaders', location: 'Sanand', headcount: 5, billRate: 450.5,
      startsAt: new Date('2026-12-20T09:00').toISOString(), endsAt: new Date('2026-12-20T17:00').toISOString(),
    }));
  });

  it('only admins get the broadcast button; the composer validates with the shared schema and sends', async () => {
    const user = userEvent.setup();
    agencyApi.listOrders.mockResolvedValue(page([]));
    agencyApi.sendBroadcast.mockResolvedValue({ data: {} });
    const { unmount } = renderOrders('customer');
    await screen.findByText('No orders yet');
    expect(screen.queryByRole('button', { name: /Broadcast/ })).not.toBeInTheDocument();
    unmount(); realtime.stop();

    renderOrders('admin');
    await user.click(await screen.findByRole('button', { name: /Broadcast/ }));
    const dialog = screen.getByRole('dialog', { name: 'Broadcast a message' });
    await user.click(within(dialog).getByRole('button', { name: 'Send now' }));
    const expected = validate(schemas.broadcastSchema, { title: '', body: '', audience: 'all', severity: 'info' }).errors;
    expect(await within(dialog).findByText(expected.title)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Title'), 'Payroll cut-off');
    await user.type(within(dialog).getByLabelText('Message'), 'Timesheets by Friday');
    await user.selectOptions(within(dialog).getByLabelText('Send to'), 'Staff members');
    await user.selectOptions(within(dialog).getByLabelText('Importance'), 'Warning');
    await user.click(within(dialog).getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(agencyApi.sendBroadcast).toHaveBeenCalledWith({ title: 'Payroll cut-off', body: 'Timesheets by Friday', audience: 'staff', severity: 'warning' }));
  });
});

describe('admin broadcast banner', () => {
  const b = (seq, severity = 'info') => ({ seq, title: `Notice ${seq}`, body: 'Details here', audience: 'all', severity, createdByName: 'Admin', createdAt: '2026-12-01T10:00:00Z' });

  it('appears the moment a broadcast arrives, is announced, critical ones are alerts, and can be dismissed', async () => {
    const user = userEvent.setup();
    signIn('customer');
    realtime.start(); sock().serverConnect();
    render(<><BroadcastBanner /><LiveRegion /></>);
    expect(screen.queryByRole('region', { name: 'Announcements' })).not.toBeInTheDocument();
    await act(async () => { sock().fire('broadcast:new', b(1)); sock().fire('broadcast:new', b(2, 'critical')); });
    const region = screen.getByRole('region', { name: 'Announcements' });
    expect(within(region).getByRole('alert')).toHaveTextContent('Notice 2');
    expect(within(region).getByRole('status')).toHaveTextContent('Notice 1');
    expect(liveRegion()).toHaveTextContent(/Urgent announcement from Admin: Notice 2/);
    await user.click(within(region).getByRole('button', { name: 'Dismiss announcement: Notice 2' }));
    expect(within(region).queryByText('Notice 2')).not.toBeInTheDocument();
  });
});

describe('reports', () => {
  const payroll = { data: [{ workerId: 'w1', name: 'Ravi Patel', shifts: 2, orders: 2, hours: 13, gross: 620 }], totals: { workers: 1, shifts: 2, hours: 13, gross: 620 } };

  it('worker: sees only "My earnings", formatted in rupees, with a totals row', async () => {
    agencyApi.report.mockResolvedValue(payroll);
    signIn('worker');
    render(<ReportsPage />);
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'My earnings' })).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'My earnings' });
    expect(within(table).getByRole('row', { name: /Ravi Patel/ })).toHaveTextContent('₹620.00');
    expect(within(table).getByRole('row', { name: /Total/ })).toHaveTextContent('₹620.00');
    expect(agencyApi.report).toHaveBeenCalledWith('payroll', expect.anything());
  });

  it('admin: three reports; switching tabs fetches that report; the date range uses the shared rule', async () => {
    const user = userEvent.setup();
    agencyApi.report.mockImplementation(async (name) => ({
      payroll, billing: { data: [{ customerId: 'c1', name: 'Acme', orders: 1, hours: 12, billable: 1200, cost: 520, margin: 680 }], totals: { customers: 1, orders: 1, hours: 12, billable: 1200, cost: 520, margin: 680 } },
      pipeline: { data: { byStatus: [{ status: 'completed', count: 2 }], fill: { orders: 1, headcount: 2, filled: 1, fillRatePct: 50 }, timeToStaff: { orders: 1, avgHours: 12 } } },
    })[name]);
    signIn('admin');
    render(<ReportsPage />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Payroll', 'Billing', 'Pipeline']);
    await user.click(screen.getByRole('tab', { name: 'Billing' }));
    const billing = await screen.findByRole('table', { name: 'Billing' });
    expect(within(billing).getByRole('row', { name: /Acme/ })).toHaveTextContent('₹680.00'); // margin is admin-only
    await user.click(screen.getByRole('tab', { name: 'Pipeline' }));
    expect(await screen.findByText('50%')).toBeInTheDocument();
    expect(screen.getByText('12 h')).toBeInTheDocument();

    const before = agencyApi.report.mock.calls.length;
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-05' } });
    await waitFor(() => expect(agencyApi.report).toHaveBeenLastCalledWith('pipeline', { from: '2026-12-05' })); // valid on its own
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } });
    expect(await screen.findByText(validate(schemas.reportQuerySchema, { from: '2026-12-05', to: '2026-12-01' }).errors.to)).toBeInTheDocument();
    expect(screen.getByLabelText('To')).toHaveAttribute('aria-invalid', 'true');
    expect(agencyApi.report.mock.calls.length).toBe(before + 1); // the invalid range never reached the API
  });

  it('customer: billing has no cost or margin column; empty and error states render', async () => {
    agencyApi.report.mockResolvedValueOnce({ data: [{ customerId: 'c1', name: 'Acme', orders: 1, hours: 12, billable: 1200 }], totals: { customers: 1, orders: 1, hours: 12, billable: 1200 } });
    signIn('customer');
    const { unmount } = render(<ReportsPage />);
    const table = await screen.findByRole('table', { name: 'My billing' });
    expect(within(table).queryByRole('columnheader', { name: /cost|margin/i })).not.toBeInTheDocument();
    unmount();

    agencyApi.report.mockResolvedValueOnce({ data: [], totals: {} });
    const again = render(<ReportsPage />);
    expect(await again.findByText('Nothing billed in this period')).toBeInTheDocument();
    again.unmount();

    agencyApi.report.mockRejectedValueOnce(new ApiError(500, 'X', 'Report failed'));
    render(<ReportsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Report failed');
  });
});

describe('navigation by role and the live connection indicator', () => {
  it('customers and workers get Orders and Reports (no Boards); admins get all three; the socket starts with the session', async () => {
    agencyApi.listOrders.mockResolvedValue(page([]));
    signIn('customer');
    const { unmount } = render(<MemoryRouter initialEntries={['/orders']}><App /></MemoryRouter>);
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getAllByRole('link').map((l) => l.textContent)).toEqual(['Orders', 'Reports']);
    expect(sock()).toBeTruthy();
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
    await act(async () => { sock().serverConnect(); });
    expect(screen.getByText('Live')).toBeInTheDocument();
    await act(async () => { sock().serverDrop(); });
    expect(screen.getByText(/Reconnecting/)).toBeInTheDocument();
    unmount();

    signIn('admin');
    render(<MemoryRouter initialEntries={['/orders']}><App /></MemoryRouter>);
    const nav2 = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav2).getAllByRole('link').map((l) => l.textContent)).toEqual(['Boards', 'Orders', 'Reports']);
  });
});
