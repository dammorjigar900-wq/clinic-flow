const request = require('supertest');
const { schemas, validate } = require('@ckn/shared');
const db = require('./helpers/db');
const f = require('./helpers/factories');
const KanbanCard = require('../src/models/KanbanCard');
const { createApp } = require('../src/app');

const app = createApp();
beforeAll(async () => { await db.connect(); await Promise.all([require('../src/models/Board'), KanbanCard, require('../src/models/KanbanActivity')].map((m) => m.init())); });
afterAll(db.disconnect);
beforeEach(db.clear);

const api = (m, url, auth, body) => request(app)[m](`/api/v1/kanban${url}`).set(auth).send(body);

async function setup(opts = {}) {
  const admin = await f.user('admin');
  const staff = await f.user('staff', await f.outlet());
  const board = (await api('post', '/boards', admin.auth, {
    name: 'Patient flow', wipMode: opts.wipMode || 'soft',
    columns: [{ name: 'Registration', wipLimit: opts.limit ?? 2 }, { name: 'Consultation', wipLimit: 0 }, { name: 'Billing' }],
    lanes: [{ name: 'Cardiology' }, { name: 'Dermatology' }],
  })).body.data;
  const [reg, con, bil] = board.columns.map((c) => c._id);
  const [card, derm] = board.lanes.map((l) => l._id);
  let n = 1000;
  const mk = async (title, lane, column, auth = staff.auth) => (await api('post', `/boards/${board._id}/cards`, auth, {
    title, patientCode: `PT-${n++}`, branch: 'Satellite', lane, column,
  })).body;
  return { admin, staff, board, reg, con, bil, card, derm, mk };
}
const titles = (res) => res.body.data.map((c) => c.title);

describe('boards & RBAC', () => {
  test('managers create boards; staff cannot; board list is cursor-paginated', async () => {
    const { admin, staff } = await setup();
    const body = { name: 'Second', columns: [{ name: 'A' }, { name: 'B' }], lanes: [{ name: 'L' }] };
    expect((await api('post', '/boards', staff.auth, body)).status).toBe(403);
    expect((await api('post', '/boards', admin.auth, body)).status).toBe(201);
    await api('post', '/boards', admin.auth, { ...body, name: 'Third' });

    const p1 = await api('get', '/boards?limit=2', staff.auth);
    expect(p1.body.data).toHaveLength(2);
    expect(p1.body.meta).toMatchObject({ hasMore: true, limit: 2 });
    const p2 = await api('get', `/boards?limit=2&cursor=${p1.body.meta.nextCursor}`, staff.auth);
    expect(p2.body.data).toHaveLength(1);
    expect(p2.body.meta).toMatchObject({ hasMore: false, nextCursor: null });
    const all = [...p1.body.data, ...p2.body.data].map((b) => b.name);
    expect(new Set(all).size).toBe(3); // no duplicates, no gaps
  });

  test('only managers change WIP limits and WIP mode', async () => {
    const { admin, staff, board, reg } = await setup();
    expect((await api('patch', `/boards/${board._id}/columns/${reg}`, staff.auth, { wipLimit: 5 })).status).toBe(403);
    const ok = await api('patch', `/boards/${board._id}/columns/${reg}`, admin.auth, { wipLimit: 5 });
    expect(ok.body.data.columns[0].wipLimit).toBe(5);
    expect((await api('patch', `/boards/${board._id}/columns/${reg}`, admin.auth, { wipLimit: -1 })).status).toBe(422);
    expect((await api('patch', `/boards/${board._id}/settings`, admin.auth, { wipMode: 'hard' })).body.data.wipMode).toBe('hard');
  });
});

describe('cursor pagination of cards (per swimlane x column cell)', () => {
  test('pages in rank order with no duplicates; ends with nextCursor null; rejects a bad cursor', async () => {
    const { staff, board, reg, card, mk } = await setup({ limit: 0 });
    for (let i = 1; i <= 5; i++) await mk(`C${i}`, card, reg);
    const q = `/boards/${board._id}/cards?lane=${card}&column=${reg}`;

    const p1 = await api('get', `${q}&limit=2`, staff.auth);
    expect(titles(p1)).toEqual(['C1', 'C2']);
    const p2 = await api('get', `${q}&limit=2&cursor=${p1.body.meta.nextCursor}`, staff.auth);
    expect(titles(p2)).toEqual(['C3', 'C4']);
    const p3 = await api('get', `${q}&limit=2&cursor=${p2.body.meta.nextCursor}`, staff.auth);
    expect(titles(p3)).toEqual(['C5']);
    expect(p3.body.meta).toMatchObject({ hasMore: false, nextCursor: null });

    const bad = await api('get', `${q}&cursor=not-a-real-cursor`, staff.auth);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_CURSOR');
    expect((await api('get', `${q}&limit=500`, staff.auth)).status).toBe(422);
  });

  test('cells are isolated: other swimlanes/columns never leak in', async () => {
    const { staff, board, reg, con, card, derm, mk } = await setup({ limit: 0 });
    await mk('cardio-reg', card, reg); await mk('derm-reg', derm, reg); await mk('cardio-con', card, con);
    const res = await api('get', `/boards/${board._id}/cards?lane=${card}&column=${reg}`, staff.auth);
    expect(titles(res)).toEqual(['cardio-reg']);
  });

  test('a lane or column from another board is rejected with 422', async () => {
    const { admin, staff, board, reg } = await setup();
    const other = (await api('post', '/boards', admin.auth, { name: 'X', columns: [{ name: 'A' }, { name: 'B' }], lanes: [{ name: 'L' }] })).body.data;
    const res = await api('get', `/boards/${board._id}/cards?lane=${other.lanes[0]._id}&column=${reg}`, staff.auth);
    expect(res.status).toBe(422);
    expect(res.body.error.fields.lane).toBeDefined();
  });
});

describe('moving cards (drag-and-drop persistence)', () => {
  test('reorders inside a cell with afterCardId (null = top) and the order persists', async () => {
    const { staff, board, reg, card, mk } = await setup({ limit: 0 });
    const a = (await mk('A', card, reg)).data; const b = (await mk('B', card, reg)).data; const c = (await mk('C', card, reg)).data;
    const list = async () => titles(await api('get', `/boards/${board._id}/cards?lane=${card}&column=${reg}`, staff.auth));

    await api('patch', `/cards/${c._id}/move`, staff.auth, { lane: card, column: reg, afterCardId: null });
    expect(await list()).toEqual(['C', 'A', 'B']);
    await api('patch', `/cards/${c._id}/move`, staff.auth, { lane: card, column: reg, afterCardId: a._id });
    expect(await list()).toEqual(['A', 'C', 'B']);
    await api('patch', `/cards/${a._id}/move`, staff.auth, { lane: card, column: reg, afterCardId: b._id });
    expect(await list()).toEqual(['C', 'B', 'A']);
  });

  test('moves across swimlane and column, updates counts, and logs activity', async () => {
    const { admin, staff, board, reg, con, card, derm, mk } = await setup({ limit: 0 });
    const a = (await mk('A', card, reg)).data;
    const res = await api('patch', `/cards/${a._id}/move`, staff.auth, { lane: derm, column: con, afterCardId: null });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ lane: String(derm), column: String(con) });
    expect(res.body.counts[String(con)]).toEqual({ total: 1, lanes: { [String(derm)]: 1 } });
    expect(res.body.counts[String(reg)]).toBeUndefined();

    const act = await api('get', `/boards/${board._id}/activity`, admin.auth);
    expect(act.body.data[0]).toMatchObject({ type: 'moved', to: { lane: 'Dermatology', column: 'Consultation' }, byName: staff.doc.name });
  });

  test('survives many inserts at the same spot (forces a rank rebalance)', async () => {
    const { staff, board, reg, card, mk } = await setup({ limit: 0 });
    const a = (await mk('A', card, reg)).data; await mk('B', card, reg);
    const moved = [];
    for (let i = 0; i < 34; i++) { // ~30 halvings exhaust the rank gap and force a rebalance
      const x = (await mk(`X${i}`, card, reg)).data;
      await api('patch', `/cards/${x._id}/move`, staff.auth, { lane: card, column: reg, afterCardId: a._id });
      moved.push(`X${i}`);
    }
    const res = await api('get', `/boards/${board._id}/cards?lane=${card}&column=${reg}&limit=50`, staff.auth);
    expect(titles(res)).toEqual(['A', ...moved.reverse(), 'B']);
  });

  test('stale version is rejected with 409 (two people dragged the same card)', async () => {
    const { staff, admin, board, reg, con, card, mk } = await setup({ limit: 0 });
    const a = (await mk('A', card, reg)).data;
    const first = await api('patch', `/cards/${a._id}/move`, staff.auth, { lane: card, column: con, version: a.version });
    expect(first.status).toBe(200);
    const stale = await api('patch', `/cards/${a._id}/move`, admin.auth, { lane: card, column: reg, version: a.version });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_CARD');
    expect(board).toBeDefined();
  });

  test('reference card must be in the target list; cannot follow itself', async () => {
    const { staff, reg, con, card, mk } = await setup({ limit: 0 });
    const a = (await mk('A', card, reg)).data; const b = (await mk('B', card, con)).data;
    expect((await api('patch', `/cards/${a._id}/move`, staff.auth, { lane: card, column: reg, afterCardId: b._id })).body.error.fields.afterCardId).toBeDefined();
    expect((await api('patch', `/cards/${a._id}/move`, staff.auth, { lane: card, column: reg, afterCardId: a._id })).status).toBe(422);
  });
});

describe('WIP limits', () => {
  test('soft mode allows going over the limit but returns a warning and correct counts', async () => {
    const { staff, reg, card, derm, mk } = await setup({ limit: 2 });
    expect((await mk('1', card, reg)).warnings).toEqual([]);
    expect((await mk('2', derm, reg)).warnings).toEqual([]);
    const third = await mk('3', card, reg);
    expect(third.warnings[0]).toMatchObject({ code: 'WIP_LIMIT_EXCEEDED', columnName: 'Registration', count: 3, limit: 2 });
    expect(third.counts[String(reg)].total).toBe(3);
    expect(staff).toBeDefined();
  });

  test('moving into a full column warns in soft mode', async () => {
    const { staff, reg, con, card, mk } = await setup({ limit: 1 });
    await mk('in-reg', card, reg);
    const x = (await mk('x', card, con)).data;
    const res = await api('patch', `/cards/${x._id}/move`, staff.auth, { lane: card, column: reg, afterCardId: null });
    expect(res.status).toBe(200);
    expect(res.body.warnings[0]).toMatchObject({ code: 'WIP_LIMIT_EXCEEDED', count: 2, limit: 1 });
  });

  test('hard mode blocks creating or moving into a full column with 409', async () => {
    const { staff, board, reg, con, card, mk } = await setup({ limit: 1, wipMode: 'hard' });
    await mk('first', card, reg);
    const blocked = await api('post', `/boards/${board._id}/cards`, staff.auth, { title: 'second', patientCode: 'PT-2000', branch: 'Bopal', lane: card, column: reg });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('WIP_LIMIT_REACHED');
    const x = (await mk('x', card, con)).data;
    expect((await api('patch', `/cards/${x._id}/move`, staff.auth, { lane: card, column: reg })).status).toBe(409);
    // reordering inside the full column is still fine
    const first = await KanbanCard.findOne({ title: 'first' });
    expect((await api('patch', `/cards/${first._id}/move`, staff.auth, { lane: card, column: reg, afterCardId: null })).status).toBe(200);
  });
});

describe('shared validation parity + card edits', () => {
  test('invalid card payload: server field errors equal the client-side schema result', async () => {
    const { staff, board, reg, card } = await setup();
    const payload = { title: '', patientCode: 'bad', branch: 'Mars', priority: 'asap', lane: String(card), column: String(reg) };
    const client = validate(schemas.cardCreateSchema, payload);
    const res = await api('post', `/boards/${board._id}/cards`, staff.auth, payload);
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toEqual(client.errors);
  });

  test('update changes fields and is logged; delete is manager-only', async () => {
    const { admin, staff, board, reg, card, mk } = await setup({ limit: 0 });
    const a = (await mk('A', card, reg)).data;
    const up = await api('patch', `/cards/${a._id}`, staff.auth, { title: 'A2', priority: 'urgent', version: a.version });
    expect(up.body.data).toMatchObject({ title: 'A2', priority: 'urgent' });
    expect((await api('delete', `/cards/${a._id}`, staff.auth)).status).toBe(403);
    const del = await api('delete', `/cards/${a._id}`, admin.auth);
    expect(del.status).toBe(200);
    const act = await api('get', `/boards/${board._id}/activity`, admin.auth);
    expect(act.body.data.map((x) => x.type)).toEqual(['deleted', 'updated', 'created']);
  });

  test('activity feed is cursor-paginated, newest first', async () => {
    const { admin, board, reg, card, mk } = await setup({ limit: 0 });
    for (let i = 1; i <= 5; i++) await mk(`T${i}`, card, reg);
    const p1 = await api('get', `/boards/${board._id}/activity?limit=3`, admin.auth);
    expect(p1.body.data.map((x) => x.cardTitle)).toEqual(['T5', 'T4', 'T3']);
    const p2 = await api('get', `/boards/${board._id}/activity?limit=3&cursor=${p1.body.meta.nextCursor}`, admin.auth);
    expect(p2.body.data.map((x) => x.cardTitle)).toEqual(['T2', 'T1']);
    expect(p2.body.meta.hasMore).toBe(false);
  });

  test('GET /boards/:id returns structure plus aggregated counts', async () => {
    const { staff, board, reg, con, card, derm, mk } = await setup({ limit: 0 });
    await mk('a', card, reg); await mk('b', derm, reg); await mk('c', card, con);
    const res = await api('get', `/boards/${board._id}`, staff.auth);
    expect(res.body.data.lanes).toHaveLength(2);
    expect(res.body.counts[String(reg)].total).toBe(2);
    expect(res.body.counts[String(reg)].lanes[String(derm)]).toBe(1);
  });
});
