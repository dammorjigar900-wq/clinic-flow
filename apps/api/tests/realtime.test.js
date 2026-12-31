const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const { startServer, emit, collect, until, pause } = require('./helpers/realtime');
const AgencyOrder = require('../src/models/AgencyOrder');

let server;
beforeAll(async () => { await db.connect(); server = await startServer(); });
afterAll(async () => { await server.close(); await db.disconnect(); });
beforeEach(db.clear);

const rest = (m, url, who, body) => request(server.url)[m](`/api/v1/agency${url}`).set(who.auth).send(body);
const iso = (d) => new Date(Date.now() + d * 864e5).toISOString();
const join = (socket, orderId, lastSeq = 0) => emit(socket, 'order:join', { orderId, lastSeq });

async function world() {
  const u = {
    admin: await f.user('admin'), customer: await f.user('customer'), other: await f.user('customer'),
    w1: await f.user('worker'), w2: await f.user('worker'), stranger: await f.user('worker'),
  };
  u.order = (await rest('post', '/orders', u.customer, { title: 'Event staff', location: 'Riverfront', headcount: 2, billRate: 500, startsAt: iso(1), endsAt: iso(1.3) })).body.data;
  return u;
}
const assign = (u, who, rate = 300) => rest('post', `/orders/${u.order._id}/assignments`, u.admin, { worker: String(who.doc._id), payRate: rate });

describe('socket authentication', () => {
  it('rejects missing, invalid, expired and disabled-account tokens; accepts a valid one', async () => {
    const u = await world();
    await expect(server.connect(undefined)).rejects.toMatchObject({ message: 'unauthorized', data: { code: 'UNAUTHORIZED', message: 'Missing token' } });
    await expect(server.connect('garbage')).rejects.toMatchObject({ data: { message: 'Invalid token' } });
    const expired = jwt.sign({ role: 'admin' }, process.env.JWT_SECRET, { subject: String(u.admin.doc._id), expiresIn: -10 });
    await expect(server.connect(expired)).rejects.toMatchObject({ data: { message: 'Token expired' } });
    const gone = await f.user('worker', null, { active: false });
    await expect(server.connect(gone.token)).rejects.toMatchObject({ data: { message: 'Account not found or disabled' } });
    const ok = await server.connect(u.admin.token);
    expect(ok.connected).toBe(true);
  });

  it('ends the connection when the token expires', async () => {
    const u = await world();
    const short = jwt.sign({ role: 'admin' }, process.env.JWT_SECRET, { subject: String(u.admin.doc._id), expiresIn: 1 });
    const s = await server.connect(short);
    const expired = collect(s, 'auth:expired');
    await until(() => !s.connected, 3500);
    expect(expired).toHaveLength(1);
  });
});

describe('rooms per order: who may join', () => {
  it('admin, the owning customer and assigned workers may join; everyone else is refused', async () => {
    const u = await world();
    const id = u.order._id;
    const [admin, customer, other, w1, stranger] = await Promise.all([u.admin, u.customer, u.other, u.w1, u.stranger].map((x) => server.connect(x.token)));

    expect((await join(admin, id)).ok).toBe(true);
    expect((await join(customer, id)).ok).toBe(true);
    expect(await join(other, id)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await join(w1, id)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    await assign(u, u.w1);
    expect((await join(w1, id)).ok).toBe(true);
    expect(await join(stranger, id)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('validates the payload with the shared schema and reports unknown orders', async () => {
    const u = await world();
    const s = await server.connect(u.admin.token);
    expect(await emit(s, 'order:join', { orderId: 'nope' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { orderId: 'Order is invalid' } } });
    expect(await join(s, 'a'.repeat(24))).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await emit(s, 'order:sync', { orderId: u.order._id, lastSeq: 0 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } }); // not joined yet
  });
});

describe('live delivery, isolation and redaction', () => {
  it('delivers each change instantly to the right audience, with each viewer\'s version of the payload', async () => {
    const u = await world();
    const id = u.order._id;
    await assign(u, u.w2, 280);  // w2 is already on the order (seq 2)
    const sock = {};
    for (const k of ['admin', 'customer', 'other', 'w1', 'w2']) sock[k] = await server.connect(u[k].token);
    const got = {};
    for (const k of Object.keys(sock)) got[k] = collect(sock[k], 'order:event');
    await join(sock.admin, id); await join(sock.customer, id); await join(sock.w2, id);
    await rest('post', `/orders/${id}/assignments`, u.admin, { worker: String(u.w1.doc._id), payRate: 310 }); // seq 3 -> only w1 may read it
    await join(sock.w1, id, 3);                                                                              // w1 joins afterwards
    await rest('post', `/orders/${id}/notes`, u.admin, { text: 'Park at gate 3' });                         // seq 4 -> everybody

    await until(() => got.w1.length >= 1 && got.w2.length >= 2 && got.customer.length >= 2 && got.admin.length >= 2);
    // admin sees pay rate
    expect(got.admin[0]).toMatchObject({ orderId: id, seq: 3, type: 'worker_assigned', data: { payRate: 310, filled: 0 } });
    // customer sees the assignment but never the pay rate
    expect(got.customer[0]).toMatchObject({ seq: 3, type: 'worker_assigned' });
    expect(got.customer[0].data.payRate).toBeUndefined();
    // the OTHER worker gets a redacted placeholder with the same seq: nothing leaks, sequence stays contiguous
    expect(got.w2[0]).toEqual({ orderId: id, seq: 3, type: 'redacted', data: null, actor: null, createdAt: expect.anything() });
    // everyone authorised gets the note with the same seq
    for (const k of ['admin', 'customer', 'w2']) expect(got[k].at(-1)).toMatchObject({ seq: 4, type: 'note_added', data: { text: 'Park at gate 3' } });
    expect(got.w1.at(-1)).toMatchObject({ seq: 4, type: 'note_added' });
    // a customer of another order and workers not on it receive nothing
    expect(got.other).toHaveLength(0);
  });

  it('publishes dashboard summaries to the right people', async () => {
    const u = await world();
    const admin = await server.connect(u.admin.token);
    const other = await server.connect(u.other.token);
    const customer = await server.connect(u.customer.token);
    const w1 = await server.connect(u.w1.token);
    const sum = { admin: collect(admin, 'order:summary'), other: collect(other, 'order:summary'), customer: collect(customer, 'order:summary'), w1: collect(w1, 'order:summary') };
    await assign(u, u.w1);
    await until(() => sum.admin.length && sum.customer.length && sum.w1.length);
    expect(sum.w1[0]).toMatchObject({ orderId: u.order._id, status: 'requested', headcount: 2, filled: 0 });
    await pause(80);
    expect(sum.other).toHaveLength(0);
  });

  it('shows how many people are watching an order', async () => {
    const u = await world();
    const a = await server.connect(u.admin.token);
    const c = await server.connect(u.customer.token);
    const counts = collect(a, 'presence:update');
    await join(a, u.order._id);
    await join(c, u.order._id);
    await until(() => counts.some((p) => p.count === 2));
    c.disconnect();
    await until(() => counts.at(-1).count === 1);
  });
});

describe('reconnect and missed-event recovery', () => {
  it('a client that was offline gets exactly the events it missed, in order, on rejoin', async () => {
    const u = await world();
    const id = u.order._id;
    const first = await server.connect(u.customer.token);
    const live = collect(first, 'order:event');
    const j = await join(first, id, 0);
    expect(j.events.map((e) => e.seq)).toEqual([1]);
    expect(j.latestSeq).toBe(1);

    first.disconnect();                                                         // network drops
    await rest('post', `/orders/${id}/transition`, u.admin, { to: 'confirmed' });  // seq 2
    await rest('post', `/orders/${id}/notes`, u.admin, { text: 'while you were away' }); // seq 3
    await assign(u, u.w1, 300);                                                 // seq 4

    const second = await server.connect(u.customer.token);                      // reconnect = a brand new socket
    const liveAfter = collect(second, 'order:event');
    const rejoin = await join(second, id, 1);                                   // "I have everything up to seq 1"
    expect(rejoin).toMatchObject({ ok: true, snapshotRequired: false, latestSeq: 4 });
    expect(rejoin.events.map((e) => [e.seq, e.type])).toEqual([[2, 'status_changed'], [3, 'note_added'], [4, 'worker_assigned']]);
    expect(rejoin.events[2].data.payRate).toBeUndefined();                      // replay is redacted exactly like live events
    expect(live).toHaveLength(0);
    await rest('post', `/orders/${id}/notes`, u.admin, { text: 'and now live again' });
    await until(() => liveAfter.length === 1);
    expect(liveAfter[0].seq).toBe(5);
  });

  it('order:sync fills a gap on an already-joined socket; the replay hides what the viewer may not read', async () => {
    const u = await world();
    const id = u.order._id;
    await assign(u, u.w1);
    const s = await server.connect(u.w1.token);
    await join(s, id, 2);
    await assign(u, u.w2);                                                      // seq 3: not for w1
    await rest('post', `/orders/${id}/notes`, u.admin, { text: 'hello' });      // seq 4
    const res = await emit(s, 'order:sync', { orderId: id, lastSeq: 2 });
    expect(res.events.map((e) => [e.seq, e.type])).toEqual([[3, 'redacted'], [4, 'note_added']]);
  });

  it('asks the client to reload a snapshot when the gap is too large or the client is ahead of the server', async () => {
    const u = await world();
    const s = await server.connect(u.admin.token);
    await AgencyOrder.updateOne({ _id: u.order._id }, { eventSeq: 900 });
    expect(await join(s, u.order._id, 0)).toMatchObject({ ok: true, snapshotRequired: true, events: [], latestSeq: 900 });
    expect(await join(s, u.order._id, 5000)).toMatchObject({ snapshotRequired: true });
  });
});

describe('permission changes while connected', () => {
  it('removing a worker ends their access immediately', async () => {
    const u = await world();
    const id = u.order._id;
    await assign(u, u.w1);
    const w1 = await server.connect(u.w1.token);
    const events = collect(w1, 'order:event');
    const revoked = collect(w1, 'order:access_revoked');
    await join(w1, id, 2);
    await rest('delete', `/orders/${id}/assignments/${u.w1.doc._id}`, u.admin);
    await until(() => revoked.length === 1);
    expect(revoked[0]).toEqual({ orderId: id, reason: 'removed' });
    expect(events.map((e) => e.type)).toEqual(['worker_removed']);              // they hear about it, then nothing more
    await rest('post', `/orders/${id}/notes`, u.admin, { text: 'private to the team' });
    await pause(100);
    expect(events).toHaveLength(1);
    expect(await join(w1, id)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('a worker who declines is taken out of the room', async () => {
    const u = await world();
    const id = u.order._id;
    await assign(u, u.w1);
    const w1 = await server.connect(u.w1.token);
    const revoked = collect(w1, 'order:access_revoked');
    await join(w1, id, 2);
    await rest('post', `/orders/${id}/my-assignment`, u.w1, { action: 'decline' });
    await until(() => revoked.length === 1);
    expect(revoked[0].reason).toBe('declined');
  });
});

describe('admin broadcast messages', () => {
  it('reaches only the chosen audience; non-admins cannot send (REST or socket)', async () => {
    const u = await world();
    const admin = await server.connect(u.admin.token);
    const customer = await server.connect(u.customer.token);
    const worker = await server.connect(u.w1.token);
    const got = { customer: collect(customer, 'broadcast:new'), worker: collect(worker, 'broadcast:new'), admin: collect(admin, 'broadcast:new') };

    await request(server.url).post('/api/v1/agency/broadcasts').set(u.admin.auth).send({ title: 'Payroll cut-off', body: 'Submit timesheets by Friday', audience: 'staff', severity: 'warning' });
    await until(() => got.worker.length === 1);
    expect(got.worker[0]).toMatchObject({ title: 'Payroll cut-off', severity: 'warning', audience: 'staff', seq: 1, createdByName: u.admin.doc.name });
    await pause(80);
    expect(got.customer).toHaveLength(0);

    const viaSocket = await emit(admin, 'admin:broadcast', { title: 'Office closed', body: 'Public holiday', audience: 'all' });
    expect(viaSocket.ok).toBe(true);
    await until(() => got.customer.length === 1 && got.worker.length === 2);
    expect(got.customer[0].seq).toBe(2);

    expect(await emit(customer, 'admin:broadcast', { title: 'Hack', body: 'x', audience: 'all' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await emit(admin, 'admin:broadcast', { title: '', body: '', audience: 'nobody' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect((await request(server.url).post('/api/v1/agency/broadcasts').set(u.customer.auth).send({ title: 'x', body: 'y', audience: 'all' })).status).toBe(403);
  });

  it('a client that was offline recovers the broadcasts it missed (only its own audience)', async () => {
    const u = await world();
    const send = (audience, title) => request(server.url).post('/api/v1/agency/broadcasts').set(u.admin.auth).send({ title, body: 'details', audience });

    const first = await server.connect(u.w1.token);
    expect(await emit(first, 'broadcast:sync', { lastSeq: null })).toMatchObject({ ok: true, broadcasts: [], latestSeq: 0 }); // first visit: no history flood
    await send('all', 'before'); // seq 1, delivered live
    first.disconnect();

    await send('customers', 'customers only'); // seq 2, not for workers
    await send('staff', 'staff only');         // seq 3
    await send('all', 'for all');              // seq 4

    const second = await server.connect(u.w1.token);
    const res = await emit(second, 'broadcast:sync', { lastSeq: 1 });
    expect(res.broadcasts.map((b) => b.title)).toEqual(['staff only', 'for all']);
    expect(res.latestSeq).toBe(4);
  });
});
