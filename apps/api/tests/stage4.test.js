const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const request = require('supertest');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const config = require('../src/config');
const AgencyOrder = require('../src/models/AgencyOrder');
const User = require('../src/models/User');
const { userCache } = require('../src/middleware/auth');
const { createApp } = require('../src/app');

beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

const app = createApp();
const api = (m, url, who, body, headers = {}) => { const r = request(app)[m](`/api/v1/agency${url}`).set(who.auth); Object.entries(headers).forEach(([k, v]) => r.set(k, v)); return r.send(body); };
const iso = (d) => new Date(Date.now() + d * 864e5).toISOString();
const order = (o = {}) => ({ title: 'Loaders', location: 'Sanand', headcount: 2, billRate: 100, startsAt: iso(1), endsAt: iso(1.3), ...o });

describe('idempotent retries (what makes the offline queue safe)', () => {
  it('replays the stored response and never repeats the action', async () => {
    const c = await f.user('customer');
    const first = await api('post', '/orders', c, order(), { 'Idempotency-Key': 'key-aaaaaaaa-1' });
    const again = await api('post', '/orders', c, order(), { 'Idempotency-Key': 'key-aaaaaaaa-1' });
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.body.data._id).toBe(first.body.data._id);
    expect(await AgencyOrder.countDocuments()).toBe(1);
  });

  it('three simultaneous retries create exactly one order', async () => {
    const c = await f.user('customer');
    const rs = await Promise.all([1, 2, 3].map(() => api('post', '/orders', c, order(), { 'Idempotency-Key': 'key-concurrent-1' })));
    expect(rs.every((r) => [201, 409].includes(r.status))).toBe(true);
    expect(rs.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    expect(await AgencyOrder.countDocuments()).toBe(1);
  });

  it('keys are per user, per route; a rejected request replays the same rejection; bad keys are refused', async () => {
    const [a, b] = [await f.user('customer'), await f.user('customer')];
    expect((await api('post', '/orders', a, order(), { 'Idempotency-Key': 'shared-key-0001' })).status).toBe(201);
    expect((await api('post', '/orders', b, order(), { 'Idempotency-Key': 'shared-key-0001' })).status).toBe(201); // other user: independent
    expect(await AgencyOrder.countDocuments()).toBe(2);

    const bad = await api('post', '/orders', a, order({ title: '' }), { 'Idempotency-Key': 'reject-key-0001' });
    const bad2 = await api('post', '/orders', a, order({ title: '' }), { 'Idempotency-Key': 'reject-key-0001' });
    expect([bad.status, bad2.status]).toEqual([422, 422]);
    expect(bad2.headers['idempotent-replay']).toBe('true');

    const admin = await f.user('admin');
    const note = await api('post', '/broadcasts', admin, { title: 'x', body: 'y', audience: 'all' }, { 'Idempotency-Key': 'shared-key-0001' });
    expect(note.status).toBe(201); // same text, different user: fine
    expect((await api('post', '/orders', a, order(), { 'Idempotency-Key': 'nope' })).body.error.code).toBe('INVALID_IDEMPOTENCY_KEY');
  });

  it('works on the other queued routes too (note, broadcast, worker response)', async () => {
    const admin = await f.user('admin'); const c = await f.user('customer'); const w = await f.user('worker');
    const o = (await api('post', '/orders', c, order())).body.data;
    await api('post', `/orders/${o._id}/assignments`, admin, { worker: String(w.doc._id), payRate: 50 });
    const n1 = await api('post', `/orders/${o._id}/notes`, admin, { text: 'hello' }, { 'Idempotency-Key': 'note-key-00001' });
    const n2 = await api('post', `/orders/${o._id}/notes`, admin, { text: 'hello' }, { 'Idempotency-Key': 'note-key-00001' });
    expect(n2.body.data.seq).toBe(n1.body.data.seq);                         // no second event was written
    const a1 = await api('post', `/orders/${o._id}/my-assignment`, w, { action: 'accept' }, { 'Idempotency-Key': 'accept-key-001' });
    const a2 = await api('post', `/orders/${o._id}/my-assignment`, w, { action: 'accept' }, { 'Idempotency-Key': 'accept-key-001' });
    expect([a1.status, a2.status]).toEqual([200, 200]);                       // a naive retry would have been a 409
    const b1 = await api('post', '/broadcasts', admin, { title: 'T', body: 'B', audience: 'all' }, { 'Idempotency-Key': 'bcast-key-0001' });
    const b2 = await api('post', '/broadcasts', admin, { title: 'T', body: 'B', audience: 'all' }, { 'Idempotency-Key': 'bcast-key-0001' });
    expect(b2.body.data.seq).toBe(b1.body.data.seq);
  });
});

describe('serving the web app from the API (one-service deployment)', () => {
  let dist; let web;
  beforeAll(() => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), 'dist-'));
    fs.mkdirSync(path.join(dist, 'assets'));
    const js = 'console.log("app");'.repeat(200);
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
    fs.writeFileSync(path.join(dist, 'sw.js'), '// sw');
    fs.writeFileSync(path.join(dist, 'manifest.webmanifest'), '{}');
    fs.writeFileSync(path.join(dist, 'icon.png'), 'png');
    fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), js);
    fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js.gz'), zlib.gzipSync(js));
    fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js.br'), zlib.brotliCompressSync(js));
    web = createApp({ webDist: dist });
  });

  it('hashed assets are cached for a year; index, service worker and manifest always revalidate', async () => {
    expect((await request(web).get('/assets/app-abc123.js')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
    for (const p of ['/', '/sw.js', '/manifest.webmanifest']) expect((await request(web).get(p)).headers['cache-control']).toBe('no-cache');
    expect((await request(web).get('/icon.png')).headers['cache-control']).toBe('public, max-age=86400');
  });

  it('serves the pre-compressed file the browser asks for (brotli, then gzip, then plain)', async () => {
    const br = await new Promise((resolve) => {
      const port = (server.address() || {}).port;
      http.get({ port, path: '/assets/app-abc123.js', headers: { 'accept-encoding': 'br, gzip' } }, (res) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ h: res.headers, body: Buffer.concat(chunks) })); });
    });
    expect(br.h['content-encoding']).toBe('br');
    expect(br.h['content-type']).toMatch(/javascript/);
    expect(zlib.brotliDecompressSync(br.body).toString()).toContain('console.log');
    const gz = await request(web).get('/assets/app-abc123.js').set('Accept-Encoding', 'gzip');
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gz.text).toContain('console.log');
    expect((await request(web).get('/assets/app-abc123.js').set('Accept-Encoding', 'identity')).headers['content-encoding']).toBeUndefined();
  });

  it('client-side routes fall back to index.html; missing files and API paths stay real 404s', async () => {
    expect((await request(web).get('/orders/123')).text).toContain('<title>app</title>');
    expect((await request(web).get('/assets/missing.js')).status).toBe(404);
    const miss = await request(web).get('/api/v1/nope');
    expect(miss.status).toBe(404);
    expect(miss.body.error.code).toBe('NOT_FOUND');
  });

  it('health reports the database state; JSON over 1 KB is gzip-compressed', async () => {
    const h = await request(app).get('/health');
    expect(h.body).toMatchObject({ status: 'ok', db: 'up' });
    const c = await f.user('customer');
    for (let i = 0; i < 12; i++) await api('post', '/orders', c, order({ title: `Order number ${i} with a reasonably long title` }));
    const res = await request(app).get('/api/v1/agency/orders?limit=10').set(c.auth).set('Accept-Encoding', 'gzip');
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.body.data).toHaveLength(10);
  });

  let server;
  beforeAll(async () => { server = http.createServer(createApp({ webDist: dist })); await new Promise((r) => server.listen(0, r)); });
  afterAll(() => new Promise((r) => server.close(r)));
});

describe('order list rows are lightweight', () => {
  it('lists omit the assignments array but keep counts, and stay role-aware', async () => {
    const admin = await f.user('admin'); const c = await f.user('customer'); const w = await f.user('worker');
    const o = (await api('post', '/orders', c, order())).body.data;
    await api('post', `/orders/${o._id}/assignments`, admin, { worker: String(w.doc._id), payRate: 40 });
    await api('post', `/orders/${o._id}/my-assignment`, w, { action: 'accept' });
    const row = (await api('get', '/orders', admin)).body.data[0];
    expect(row.assignments).toBeUndefined();
    expect(row).toMatchObject({ filled: 1, headcount: 2, customer: { name: c.doc.name }, billRate: 100 });
    expect((await api('get', '/orders', w)).body.data[0].billRate).toBeUndefined();
  });
});

describe('authenticated-user cache', () => {
  afterEach(() => { config.userCacheTtlMs = 0; userCache.clear(); });
  it('saves a lookup per request; a deactivated user is cut off once the cache entry expires or is cleared', async () => {
    config.userCacheTtlMs = 60000;
    const u = await f.user('admin');
    const spy = jest.spyOn(User, 'findById');
    expect((await request(app).get('/api/v1/auth/me').set(u.auth)).status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set(u.auth)).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);                                   // second request came from the cache
    await User.updateOne({ _id: u.doc._id }, { active: false });
    expect((await request(app).get('/api/v1/auth/me').set(u.auth)).status).toBe(200); // still cached: the documented trade-off
    userCache.clear();
    expect((await request(app).get('/api/v1/auth/me').set(u.auth)).status).toBe(401);
    spy.mockRestore();
  });
});
