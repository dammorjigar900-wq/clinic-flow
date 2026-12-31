// Usage: node perf/api-bench.mjs [baseUrl] [outFile]   (API must be running on a seeded database)
import http from 'http';
import fs from 'fs';

const BASE = new URL(process.argv[2] || 'http://localhost:3000');
const OUT = process.argv[3];
const N = Number(process.env.BENCH_N || 300), CONC = Number(process.env.BENCH_CONC || 8), WARM = 20;
const agent = new http.Agent({ keepAlive: true, maxSockets: CONC });

function call(path, { method = 'GET', token, body, encoding = 'gzip, br' } = {}) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const req = http.request({ agent, host: BASE.hostname, port: BASE.port, path, method, headers: { 'accept-encoding': encoding, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) } }, (res) => {
      let bytes = 0; const chunks = [];
      res.on('data', (c) => { bytes += c.length; chunks.push(c); });
      res.on('end', () => resolve({ ms: performance.now() - t0, status: res.statusCode, bytes, enc: res.headers['content-encoding'] || 'none', body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}
const json = async (path, o) => { const r = await call(path, { ...o, encoding: 'identity' }); return JSON.parse(r.body.toString()); };
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];

async function bench(name, path, token) {
  for (let i = 0; i < WARM; i++) await call(path, { token });
  const lat = []; let bytes = 0; let enc = ''; let bad = 0; let i = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (i < N) { i += 1; const r = await call(path, { token }); lat.push(r.ms); bytes = r.bytes; enc = r.enc; if (r.status !== 200) bad += 1; }
  }));
  const wall = (performance.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  return { name, p50: +pct(lat, 50).toFixed(1), p95: +pct(lat, 95).toFixed(1), p99: +pct(lat, 99).toFixed(1), rps: Math.round(N / wall), responseBytes: bytes, encoding: enc, errors: bad };
}

const login = async (email) => (await json('/api/v1/auth/login', { method: 'POST', body: { email, password: 'ChangeMe-12345' } })).token;
const admin = await login('admin@example.com');
const orders = await json('/api/v1/agency/orders?limit=10', { token: admin });
const oid = orders.data.find((o) => o.title === 'Hotel banquet staff')?._id || orders.data[0]._id;
const boards = await json('/api/v1/kanban/boards?limit=1', { token: admin });
const board = await json(`/api/v1/kanban/boards/${boards.data[0]._id}`, { token: admin });
const lane = board.data.lanes[0]._id, col = board.data.columns[2]._id;

const plan = [
  ['GET /agency/orders (10 rows)', '/api/v1/agency/orders?limit=10'],
  ['GET /agency/orders/:id', `/api/v1/agency/orders/${oid}`],
  ['GET /agency/orders/:id/events', `/api/v1/agency/orders/${oid}/events?limit=10`],
  ['GET /agency/reports/payroll', '/api/v1/agency/reports/payroll'],
  ['GET /agency/reports/billing', '/api/v1/agency/reports/billing'],
  ['GET /agency/reports/pipeline', '/api/v1/agency/reports/pipeline'],
  ['GET /kanban/boards/:id', `/api/v1/kanban/boards/${boards.data[0]._id}`],
  ['GET /kanban/boards/:id/cards (cell)', `/api/v1/kanban/boards/${boards.data[0]._id}/cards?lane=${lane}&column=${col}&limit=6`],
  ['GET /stock/summary', '/api/v1/stock/summary'],
];
const results = [];
for (const [name, path] of plan) { const r = await bench(name, path, admin); results.push(r); console.log(`${name.padEnd(38)} p50 ${String(r.p50).padStart(6)} ms  p95 ${String(r.p95).padStart(6)} ms  ${String(r.rps).padStart(5)} req/s  ${String(r.responseBytes).padStart(7)} B (${r.encoding})${r.errors ? '  ERRORS ' + r.errors : ''}`); }
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ when: new Date().toISOString(), n: N, concurrency: CONC, results }, null, 2));
agent.destroy();
