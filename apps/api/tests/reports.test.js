const fs = require('fs');
const path = require('path');
const request = require('supertest');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const AgencyOrder = require('../src/models/AgencyOrder');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(db.clear);

const get = (url, who) => request(app).get(`/api/v1/agency/reports/${url}`).set(who.auth);
const daysAgo = (d) => new Date(Date.now() - d * 864e5);

/**
 * Fixture (all numbers chosen so expectations are easy to check by hand):
 *   O1 customer C1, bill 100/h : W1 8h @40, W2 4h @50           (checked out 2 days ago)
 *   O2 customer C2, bill 200/h : W1 5h @60                      (checked out 3 days ago)
 *   O3 customer C1, bill 100/h : W1 10h @40                     (checked out 45 days ago -> outside the default 30 days)
 *   O4 customer C1             : W2 still checked in (not paid yet)
 */
async function world() {
  const u = { admin: await f.user('admin'), c1: await f.user('customer'), c2: await f.user('customer'), w1: await f.user('worker'), w2: await f.user('worker'), w3: await f.user('worker') };
  const shift = (who, hours, payRate, ago, status = 'checked_out') => ({ worker: who.doc._id, status, payRate, hours, checkedInAt: daysAgo(ago + 0.3), ...(status === 'checked_out' ? { checkedOutAt: daysAgo(ago) } : {}) });
  const base = { location: 'Ahmedabad', headcount: 2, startsAt: daysAgo(5), endsAt: daysAgo(4) };
  await AgencyOrder.create([
    { ...base, customer: u.c1.doc._id, title: 'O1', billRate: 100, status: 'completed', createdAt: daysAgo(6), staffedAt: daysAgo(5.5), assignments: [shift(u.w1, 8, 40, 2), shift(u.w2, 4, 50, 2)] },
    { ...base, customer: u.c2.doc._id, title: 'O2', billRate: 200, status: 'completed', assignments: [shift(u.w1, 5, 60, 3)] },
    { ...base, customer: u.c1.doc._id, title: 'O3', billRate: 100, status: 'completed', createdAt: daysAgo(46), assignments: [shift(u.w1, 10, 40, 45)] },
    { ...base, customer: u.c1.doc._id, title: 'O4', billRate: 100, status: 'in_progress', assignments: [shift(u.w2, 0, 50, 0, 'checked_in')] },
  ]);
  return u;
}

describe('payroll report', () => {
  it('aggregates hours and gross pay per worker for the last 30 days, sorted by pay, with totals', async () => {
    const u = await world();
    const res = (await get('payroll', u.admin)).body;
    expect(res.data).toEqual([
      { workerId: String(u.w1.doc._id), name: u.w1.doc.name, shifts: 2, orders: 2, hours: 13, gross: 620 },   // 8*40 + 5*60
      { workerId: String(u.w2.doc._id), name: u.w2.doc.name, shifts: 1, orders: 1, hours: 4, gross: 200 },    // 4*50
    ]);
    expect(res.totals).toEqual({ workers: 2, shifts: 3, hours: 17, gross: 820 });
  });

  it('honours the date range (older shifts appear when asked for)', async () => {
    const u = await world();
    const from = daysAgo(60).toISOString().slice(0, 10);
    const res = (await get(`payroll?from=${from}`, u.admin)).body;
    expect(res.data[0]).toMatchObject({ name: u.w1.doc.name, hours: 23, gross: 1020 }); // + 10h @40
    // ranges are whole calendar days: from = the day of the 2-day-old shifts excludes the 3-day-old one
    const day = (d) => daysAgo(d).toISOString().slice(0, 10);
    const narrow = (await get(`payroll?from=${day(2)}&to=${day(0)}`, u.admin)).body;
    expect(narrow.totals).toMatchObject({ workers: 2, hours: 12, gross: 520 }); // W1 8h@40 + W2 4h@50
    const one = (await get(`payroll?from=${day(3)}&to=${day(3)}`, u.admin)).body;
    expect(one.data.map((r) => [r.name, r.hours])).toEqual([[u.w1.doc.name, 5]]); // only the 3-day-old shift
  });

  it('is scoped INSIDE the pipeline: a worker only ever sees their own pay; customers are refused', async () => {
    const u = await world();
    const own = (await get('payroll', u.w2)).body;
    expect(own.data).toHaveLength(1);
    expect(own.data[0]).toMatchObject({ name: u.w2.doc.name, gross: 200 });
    expect(own.totals).toMatchObject({ workers: 1, gross: 200 });
    expect((await get('payroll', u.w3)).body.data).toEqual([]);
    expect((await get('payroll', u.w3)).body.totals).toEqual({ workers: 0, shifts: 0, hours: 0, gross: 0 });
    expect((await get('payroll', u.c1)).status).toBe(403);
  });

  it('validates the date range with the shared schema', async () => {
    const u = await world();
    const res = await get('payroll?from=2026-12-05&to=2026-12-01', u.admin);
    expect(res.status).toBe(422);
    expect(res.body.error.fields.to).toBe('To must not be before From');
  });
});

describe('billing report', () => {
  it('admin sees billable, cost and margin per customer, with totals', async () => {
    const u = await world();
    const res = (await get('billing', u.admin)).body;
    expect(res.data).toEqual([
      { customerId: String(u.c1.doc._id), name: u.c1.doc.name, orders: 1, hours: 12, billable: 1200, cost: 520, margin: 680 },
      { customerId: String(u.c2.doc._id), name: u.c2.doc.name, orders: 1, hours: 5, billable: 1000, cost: 300, margin: 700 },
    ]);
    expect(res.totals).toEqual({ customers: 2, orders: 2, hours: 17, billable: 2200, cost: 820, margin: 1380 });
  });

  it('a customer sees only their own spend and NEVER cost or margin (stripped by the pipeline)', async () => {
    const u = await world();
    const res = (await get('billing', u.c1)).body;
    expect(res.data).toEqual([{ customerId: String(u.c1.doc._id), name: u.c1.doc.name, orders: 1, hours: 12, billable: 1200 }]);
    expect(res.totals).toEqual({ customers: 1, orders: 1, hours: 12, billable: 1200 });
    expect(JSON.stringify(res)).not.toMatch(/cost|margin|payRate/);
    expect((await get('billing', u.w1)).status).toBe(403);
  });
});

describe('pipeline report', () => {
  it('counts orders per status, how full active orders are, and time-to-staff, in one $facet', async () => {
    const u = await world();
    const { data } = (await get('pipeline', u.admin)).body;
    expect(data.byStatus).toEqual([{ status: 'completed', count: 2 }, { status: 'in_progress', count: 1 }]); // O3 was created 46 days ago
    expect(data.fill).toEqual({ orders: 1, headcount: 2, filled: 1, fillRatePct: 50 });
    expect(data.timeToStaff).toEqual({ orders: 1, avgHours: 12 });
    const mine = (await get('pipeline', u.c2)).body.data;
    expect(mine.byStatus).toEqual([{ status: 'completed', count: 1 }]);
    expect((await get('pipeline', u.w1)).status).toBe(403);
  });
});

describe('the "no in-memory filtering" constraint', () => {
  it('each report is exactly one aggregate() call on the database', async () => {
    const u = await world();
    const spy = jest.spyOn(AgencyOrder, 'aggregate');
    for (const [url, who] of [['payroll', u.admin], ['billing', u.admin], ['pipeline', u.admin]]) {
      spy.mockClear();
      expect((await get(url, who)).status).toBe(200);
      expect(spy).toHaveBeenCalledTimes(1);
    }
    spy.mockRestore();
  });

  it('the report service source contains no in-memory filter/reduce/sort/find/map', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/services/reportService.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // ignore comments
    expect(src).not.toMatch(/\.(filter|reduce|sort|find|map|forEach|flatMap|slice)\(/);
    expect(src).toMatch(/\.aggregate\(/);
  });
});
