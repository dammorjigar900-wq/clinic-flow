const request = require('supertest');
const { schemas, validate } = require('@ckn/shared');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const AgencyOrder = require('../src/models/AgencyOrder');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

const api = (m, url, auth, body) => request(app)[m](`/api/v1/agency${url}`).set(auth).send(body);
const iso = (days) => new Date(Date.now() + days * 864e5).toISOString();
const orderBody = (o = {}) => ({ title: 'Warehouse loaders', location: 'Sanand GIDC', headcount: 2, billRate: 450, startsAt: iso(1), endsAt: iso(1.4), ...o });

async function world() {
  const admin = await f.user('admin');
  const customer = await f.user('customer');
  const other = await f.user('customer');
  const w1 = await f.user('worker');
  const w2 = await f.user('worker');
  const w3 = await f.user('worker');
  const order = (await api('post', '/orders', customer.auth, orderBody())).body.data;
  return { admin, customer, other, w1, w2, w3, order };
}
const assign = (w, who, id, rate = 300) => api('post', `/orders/${id}/assignments`, w.admin.auth, { worker: String(who.doc._id), payRate: rate });
const act = (who, id, action) => api('post', `/orders/${id}/my-assignment`, who.auth, { action });
const move = (who, id, to) => api('post', `/orders/${id}/transition`, who.auth, { to });

describe('placing and viewing orders', () => {
  test('only customers place orders; the new order starts as requested with event seq 1', async () => {
    const { admin, customer, w1 } = await world();
    expect((await api('post', '/orders', admin.auth, orderBody())).status).toBe(403);
    expect((await api('post', '/orders', w1.auth, orderBody())).status).toBe(403);
    const res = await api('post', '/orders', customer.auth, orderBody());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'requested', seq: 1, filled: 0, headcount: 2, billRate: 450 });
  });

  test('invalid payloads: server field errors equal the client-side schema result; past start is a server-only rule', async () => {
    const { customer } = await world();
    const bad = { title: '', location: '', headcount: 0, billRate: -5, startsAt: 'soon', endsAt: 'later' };
    const res = await api('post', '/orders', customer.auth, bad);
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toEqual(validate(schemas.orderCreateSchema, bad).errors);
    const past = await api('post', '/orders', customer.auth, orderBody({ startsAt: iso(-2), endsAt: iso(-1) }));
    expect(past.body.error.fields.startsAt).toMatch(/future/);
  });

  test('each role gets its own view: no pay rates for customers, no bill rate and only own assignment for workers', async () => {
    const { admin, customer, other, w1, w2, order } = await world();
    await assign({ admin }, w1, order._id, 310);
    await assign({ admin }, w2, order._id, 320);

    const asAdmin = (await api('get', `/orders/${order._id}`, admin.auth)).body.data;
    expect(asAdmin.billRate).toBe(450);
    expect(asAdmin.assignments.map((a) => a.payRate).sort()).toEqual([310, 320]);

    const asCustomer = (await api('get', `/orders/${order._id}`, customer.auth)).body.data;
    expect(asCustomer.billRate).toBe(450);
    expect(asCustomer.assignments).toHaveLength(2);
    asCustomer.assignments.forEach((a) => expect(a.payRate).toBeUndefined());

    const asWorker = (await api('get', `/orders/${order._id}`, w1.auth)).body.data;
    expect(asWorker.billRate).toBeUndefined();
    expect(asWorker.assignments).toHaveLength(1);
    expect(asWorker.assignments[0]).toMatchObject({ payRate: 310 });
    expect(asWorker.assignments[0].worker.name).toBe(w1.doc.name);

    expect((await api('get', `/orders/${order._id}`, other.auth)).status).toBe(403);
    const stranger = await f.user('worker');
    expect((await api('get', `/orders/${order._id}`, stranger.auth)).status).toBe(403);
  });

  test('lists are scoped by role and cursor-paginated', async () => {
    const { admin, customer, other, w1, order } = await world();
    await api('post', '/orders', customer.auth, orderBody({ title: 'Second' }));
    await api('post', '/orders', other.auth, orderBody({ title: 'Not yours' }));
    await assign({ admin }, w1, order._id);

    expect((await api('get', '/orders', admin.auth)).body.data).toHaveLength(3);
    const mine = await api('get', '/orders?limit=1', customer.auth);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.meta.hasMore).toBe(true);
    const next = await api('get', `/orders?limit=1&cursor=${mine.body.meta.nextCursor}`, customer.auth);
    expect(next.body.data[0].title).toBe('Warehouse loaders');
    expect(next.body.meta.hasMore).toBe(false);
    expect((await api('get', '/orders', w1.auth)).body.data.map((o) => o._id)).toEqual([order._id]);
  });
});

describe('order lifecycle and permissions', () => {
  test('full happy path: confirm, assign, accept (auto-staffed), start, check in/out, complete; event seq is contiguous', async () => {
    const w = await world();
    expect((await move(w.customer, w.order._id, 'confirmed')).status).toBe(403);   // customers cannot confirm
    expect((await move(w.admin, w.order._id, 'confirmed')).body.data.status).toBe('confirmed');
    await assign(w, w.w1, w.order._id);
    await assign(w, w.w2, w.order._id);

    expect((await act(w.w1, w.order._id, 'accept')).body.data.status).toBe('confirmed');
    const staffed = (await act(w.w2, w.order._id, 'accept')).body.data;
    expect(staffed).toMatchObject({ status: 'staffed', filled: 2 });

    expect((await act(w.w1, w.order._id, 'check_in')).status).toBe(409); // not started yet
    expect((await move(w.admin, w.order._id, 'in_progress')).body.data.status).toBe('in_progress');
    expect((await act(w.w1, w.order._id, 'check_in')).body.data.assignments[0].status).toBe('checked_in');
    expect((await move(w.admin, w.order._id, 'completed')).status).toBe(409); // w1 is still on shift
    const out = (await act(w.w1, w.order._id, 'check_out')).body.data.assignments[0];
    expect(out).toMatchObject({ status: 'checked_out' });
    expect(out.hours).toBeGreaterThanOrEqual(0);
    await act(w.w2, w.order._id, 'check_in'); await act(w.w2, w.order._id, 'check_out');
    expect((await move(w.admin, w.order._id, 'completed')).body.data.status).toBe('completed');

    const events = (await api('get', `/orders/${w.order._id}/events?limit=50`, w.admin.auth)).body.data;
    const seqs = events.map((e) => e.seq).reverse();
    expect(seqs).toEqual(seqs.map((_, i) => i + 1)); // 1..n, no holes
    expect(events.find((e) => e.data && e.data.auto)).toMatchObject({ type: 'status_changed', data: { to: 'staffed', auto: true } });
  });

  test('a decline or removal un-staffs the order automatically', async () => {
    const w = await world();
    await move(w.admin, w.order._id, 'confirmed');
    await assign(w, w.w1, w.order._id); await assign(w, w.w2, w.order._id);
    await act(w.w1, w.order._id, 'accept'); await act(w.w2, w.order._id, 'accept');
    expect((await api('get', `/orders/${w.order._id}`, w.admin.auth)).body.data.status).toBe('staffed');
    const declined = (await act(w.w2, w.order._id, 'decline')).body.data;
    expect(declined.assignments[0].status).toBe('declined');
    const after = (await api('get', `/orders/${w.order._id}`, w.admin.auth)).body.data;
    expect(after).toMatchObject({ status: 'confirmed', filled: 1 });
    // declined worker lost access; admin can re-staff with someone else
    expect((await api('get', `/orders/${w.order._id}`, w.w2.auth)).status).toBe(403);
    expect((await assign(w, w.w3, w.order._id)).status).toBe(201);
    expect((await api('delete', `/orders/${w.order._id}/assignments/${w.w1.doc._id}`, w.admin.auth)).body.data.filled).toBe(0);
  });

  test('role rules: customers may only cancel their own order; workers cannot transition; invalid transitions are 409', async () => {
    const w = await world();
    expect((await move(w.other, w.order._id, 'cancelled')).status).toBe(403);
    expect((await move(w.w1, w.order._id, 'confirmed')).status).toBe(403);
    expect((await move(w.admin, w.order._id, 'completed')).body.error.code).toBe('INVALID_STATE_TRANSITION');
    expect((await move(w.customer, w.order._id, 'cancelled')).body.data.status).toBe('cancelled');
    expect((await move(w.admin, w.order._id, 'confirmed')).status).toBe(409); // terminal
    const staff = await f.user('staff', await f.outlet());
    expect((await move(staff, w.order._id, 'confirmed')).status).toBe(403);
  });

  test('assignment rules: one active worker per slot, never more workers than headcount, only real workers', async () => {
    const w = await world();
    expect((await assign(w, w.w1, w.order._id)).status).toBe(201);
    expect((await assign(w, w.w1, w.order._id)).body.error.code).toBe('ALREADY_ASSIGNED');
    expect((await api('post', `/orders/${w.order._id}/assignments`, w.admin.auth, { worker: String(w.customer.doc._id), payRate: 10 })).status).toBe(422);
    expect((await assign(w, w.w2, w.order._id)).status).toBe(201);
    expect((await assign(w, w.w3, w.order._id)).body.error.code).toBe('ORDER_FULL');
    expect((await api('post', `/orders/${w.order._id}/assignments`, w.customer.auth, { worker: String(w.w3.doc._id), payRate: 10 })).status).toBe(403);
  });

  test('worker actions need an assignment; notes and workers list are admin-only', async () => {
    const w = await world();
    expect((await act(w.w3, w.order._id, 'accept')).status).toBe(403);
    expect((await act(w.customer, w.order._id, 'accept')).status).toBe(403);
    expect((await api('post', `/orders/${w.order._id}/notes`, w.customer.auth, { text: 'hi' })).status).toBe(403);
    expect((await api('post', `/orders/${w.order._id}/notes`, w.admin.auth, { text: 'Gate 3 is open' })).body.data.seq).toBe(2);
    expect((await api('get', '/workers', w.customer.auth)).status).toBe(403);
    const page = await api('get', '/workers?limit=2', w.admin.auth);
    expect(page.body.data).toHaveLength(2);
    expect(page.body.meta.hasMore).toBe(true);
  });
});

describe('race conditions', () => {
  test('two simultaneous status changes: exactly one wins, the loser gets 409', async () => {
    const w = await world();
    const [a, b] = await Promise.all([move(w.admin, w.order._id, 'confirmed'), move(w.customer, w.order._id, 'cancelled')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const events = await api('get', `/orders/${w.order._id}/events`, w.admin.auth);
    expect(events.body.data.filter((e) => e.type === 'status_changed')).toHaveLength(2); // created + the ONE winner
  });

  test('concurrent assigns never exceed headcount (atomic guard)', async () => {
    const admin = await f.user('admin');
    const customer = await f.user('customer');
    const order = (await api('post', '/orders', customer.auth, orderBody({ headcount: 1 }))).body.data;
    const workers = await Promise.all([f.user('worker'), f.user('worker'), f.user('worker'), f.user('worker')]);
    const results = await Promise.all(workers.map((x) => assign({ admin }, x, order._id)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    expect((await AgencyOrder.findById(order._id)).assignments).toHaveLength(1);
  });

  test('20 concurrent events get unique, contiguous sequence numbers', async () => {
    const w = await world();
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => api('post', `/orders/${w.order._id}/notes`, w.admin.auth, { text: `update ${i}` })));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const events = (await api('get', `/orders/${w.order._id}/events?limit=50`, w.admin.auth)).body.data;
    expect(events.map((e) => e.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
    expect((await AgencyOrder.findById(w.order._id)).eventSeq).toBe(21);
  });
});

describe('event timeline (read as a specific viewer, redaction decided by MongoDB)', () => {
  test('a worker sees other workers\' events as redacted placeholders; customers never see pay rates', async () => {
    const w = await world();
    await assign(w, w.w1, w.order._id, 310);
    await assign(w, w.w2, w.order._id, 320);
    const forW1 = (await api('get', `/orders/${w.order._id}/events?limit=50`, w.w1.auth)).body.data.reverse();
    expect(forW1.map((e) => e.type)).toEqual(['status_changed', 'worker_assigned', 'redacted']);
    expect(forW1[1].data.payRate).toBe(310);
    expect(forW1[2]).toMatchObject({ seq: 3, data: null, actor: null });
    const forCustomer = (await api('get', `/orders/${w.order._id}/events?limit=50`, w.customer.auth)).body.data;
    forCustomer.forEach((e) => expect(e.data && e.data.payRate).toBeUndefined());
    expect(forCustomer.filter((e) => e.type === 'worker_assigned')).toHaveLength(2);
  });

  test('timeline is cursor-paginated newest first', async () => {
    const w = await world();
    for (let i = 0; i < 4; i++) await api('post', `/orders/${w.order._id}/notes`, w.admin.auth, { text: `n${i}` });
    const p1 = await api('get', `/orders/${w.order._id}/events?limit=2`, w.admin.auth);
    expect(p1.body.data.map((e) => e.seq)).toEqual([5, 4]);
    const p2 = await api('get', `/orders/${w.order._id}/events?limit=2&cursor=${p1.body.meta.nextCursor}`, w.admin.auth);
    expect(p2.body.data.map((e) => e.seq)).toEqual([3, 2]);
    const p3 = await api('get', `/orders/${w.order._id}/events?limit=2&cursor=${p2.body.meta.nextCursor}`, w.admin.auth);
    expect(p3.body.data.map((e) => e.seq)).toEqual([1]);
    expect(p3.body.meta).toMatchObject({ hasMore: false, nextCursor: null });
  });
});

describe('broadcast REST', () => {
  test('admin only to send; history is audience-scoped and cursor-paginated; validation matches the shared schema', async () => {
    const { admin, customer, w1 } = await world();
    const mk = (audience, title) => api('post', '/broadcasts', admin.auth, { title, body: 'Details', audience });
    expect((await api('post', '/broadcasts', customer.auth, { title: 'x', body: 'y', audience: 'all' })).status).toBe(403);
    await mk('all', 'For everyone'); await mk('customers', 'For customers'); await mk('staff', 'For staff');

    const titles = async (who) => (await api('get', '/broadcasts', who.auth)).body.data.map((b) => b.title);
    expect(await titles(customer)).toEqual(['For customers', 'For everyone']);
    expect(await titles(w1)).toEqual(['For staff', 'For everyone']);
    expect(await titles(admin)).toHaveLength(3);
    const page = await api('get', '/broadcasts?limit=1', admin.auth);
    expect(page.body.meta.hasMore).toBe(true);

    const bad = { title: '', body: '', audience: 'nobody' };
    const res = await api('post', '/broadcasts', admin.auth, bad);
    expect(res.body.error.fields).toEqual(validate(schemas.broadcastSchema, bad).errors);
  });
});
