'use strict';
const AgencyOrder = require('../models/AgencyOrder');
const OrderEvent = require('../models/OrderEvent');
const User = require('../models/User');
const AppError = require('../utils/AppError');
const { paginate, encode, decode } = require('../utils/cursor');
const { withTransaction } = require('../utils/transaction');
const publisher = require('../realtime/publish');
const { toOrderView, toOrderSummary, sanitizeEvent, redactEvent, filledOf } = require('../realtime/views');
const { visibleEventsPipeline } = require('./eventQueries');
const { ORDER_TRANSITIONS, ORDER_CUSTOMER_CANCELLABLE, REALTIME } = require('@ckn/shared');

const ALL = ['admin', 'customer', 'worker'];
const SYSTEM = { _id: 'system', name: 'System', role: 'system' };
const actorOf = (u) => ({ _id: String(u._id), name: u.name, role: u.role });
const everyone = () => ({ roles: ALL, users: [] });
const onlyWorker = (workerId) => ({ roles: ['admin', 'customer'], users: [workerId] });
const POPULATE = [{ path: 'customer', select: 'name' }, { path: 'assignments.worker', select: 'name' }];
const openStatuses = ['requested', 'confirmed', 'staffed'];

function canAccess(order, user) {
  const id = String(user._id);
  const ref = (v) => String(v && v._id ? v._id : v);
  if (user.role === 'admin') return true;
  if (user.role === 'customer') return ref(order.customer) === id;
  if (user.role === 'worker') return order.assignments.some((a) => ref(a.worker) === id && a.status !== 'declined');
  return false;
}

/**
 * ONE atomic step: conditionally update the order (guard = compare-and-set), bump its event counter and append the
 * event, all inside the caller's transaction. Because both writes touch the same order document, concurrent steps
 * serialise: seq order == commit order and the log never has holes.
 */
async function step(session, orderId, guard, update, build) {
  const { $inc, ...rest } = update;
  const order = await AgencyOrder.findOneAndUpdate({ _id: orderId, ...guard }, { ...rest, $inc: { ...$inc, eventSeq: 1 } }, { new: true, session });
  if (!order) return null;
  const spec = build(order);
  const [doc] = await OrderEvent.create([{
    order: order._id, seq: order.eventSeq, type: spec.type, audience: spec.audience, actor: spec.actor,
    data: { ...spec.data, status: order.status, filled: filledOf(order.assignments) },
  }], { session });
  return { order, event: doc.toObject() };
}

/** confirmed <-> staffed happens by itself when enough workers have accepted. */
async function rebalanceStaffing(session, order) {
  const filled = filledOf(order.assignments);
  const audience = everyone();
  if (order.status === 'confirmed' && filled >= order.headcount) {
    return step(session, order._id, { status: 'confirmed' }, { $set: { status: 'staffed', staffedAt: new Date() } },
      () => ({ type: 'status_changed', data: { from: 'confirmed', to: 'staffed', auto: true }, audience, actor: SYSTEM }));
  }
  if (order.status === 'staffed' && filled < order.headcount) {
    return step(session, order._id, { status: 'staffed' }, { $set: { status: 'confirmed' }, $unset: { staffedAt: 1 } },
      () => ({ type: 'status_changed', data: { from: 'staffed', to: 'confirmed', auto: true }, audience, actor: SYSTEM }));
  }
  return null;
}

async function viewOf(orderId, user) {
  const order = await AgencyOrder.findById(orderId).populate(POPULATE).lean();
  return toOrderView(order, user.role, user._id);
}

/** After the transaction committed: push to sockets, then return the caller's own view (with the new seq). */
async function finish(result, user, { revoked = [] } = {}) {
  const plain = result.order.toObject();
  publisher.publish({ ...plain, filled: filledOf(plain.assignments) }, result.events, { revoked });
  return viewOf(result.order._id, user);
}

async function stateConflict(orderId, message, code = 'STATE_CHANGED') {
  const exists = await AgencyOrder.exists({ _id: orderId });
  return exists ? AppError.conflict(message, code) : AppError.notFound('Order');
}

/* ------------------------------ queries ------------------------------ */
async function getOrder(id, user) {
  const order = await AgencyOrder.findById(id).populate(POPULATE).lean();
  if (!order) throw AppError.notFound('Order');
  if (!canAccess(order, user)) throw AppError.forbidden('You cannot access this order');
  return toOrderView(order, user.role, user._id);
}

async function listOrders(user, { cursor, limit, status }) {
  const filter = status ? { status } : {};
  if (user.role === 'customer') filter.customer = user._id;
  else if (user.role === 'worker') filter.assignments = { $elemMatch: { worker: user._id, status: { $ne: 'declined' } } };
  else if (user.role !== 'admin') throw AppError.forbidden();
  const page = await paginate(AgencyOrder, filter, { field: 'createdAt', dir: -1, limit, cursor, isDate: true, populate: [{ path: 'customer', select: 'name' }] });
  page.data = page.data.map((o) => toOrderSummary(o, user.role));
  return page;
}

async function listWorkers({ cursor, limit }) {
  return paginate(User, { role: 'worker', active: true }, { field: 'name', dir: 1, limit, cursor, project: 'name email' });
}

const shape = (row, role) => (row.type === 'redacted' ? redactEvent(row) : sanitizeEvent(row, role));

/** Timeline (newest first, cursor-paginated). */
async function listEvents(user, orderId, { cursor, limit }) {
  const order = await AgencyOrder.findById(orderId).select('customer assignments').lean();
  if (!order) throw AppError.notFound('Order');
  if (!canAccess(order, user)) throw AppError.forbidden('You cannot access this order');
  const match = cursor ? { seq: { $lt: decode(cursor).v } } : {};
  const rows = await OrderEvent.aggregate(visibleEventsPipeline({ orderId, role: user.role, userId: user._id, match, sort: -1, limit: limit + 1 }));
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  return {
    data: page.map((r) => shape(r, user.role)),
    meta: { limit, hasMore, nextCursor: hasMore ? encode({ v: page[page.length - 1].seq, id: String(orderId) }) : null },
  };
}

/** Missed-event recovery: everything after lastSeq, or "reload the snapshot" if the gap is too big (or the client is ahead). */
async function replayEvents(user, orderId, lastSeq, latestSeq) {
  if (lastSeq > latestSeq || latestSeq - lastSeq > REALTIME.MAX_REPLAY) return { events: [], snapshotRequired: true };
  const rows = await OrderEvent.aggregate(visibleEventsPipeline({
    orderId, role: user.role, userId: user._id, match: { seq: { $gt: lastSeq, $lte: latestSeq } }, sort: 1, limit: REALTIME.MAX_REPLAY,
  }));
  return { events: rows.map((r) => shape(r, user.role)), snapshotRequired: false };
}

/* ------------------------------ commands ------------------------------ */
async function createOrder(body, user, { allowPast = false } = {}) {
  if (user.role !== 'customer') throw AppError.forbidden('Only customers can place orders');
  const startsAt = new Date(body.startsAt);
  if (!allowPast && startsAt <= new Date()) throw AppError.invalid({ startsAt: 'Start must be in the future' });
  const result = await withTransaction(async (session) => {
    const [doc] = await AgencyOrder.create([{
      customer: user._id, title: body.title, description: body.description, location: body.location,
      headcount: body.headcount, billRate: body.billRate, startsAt, endsAt: new Date(body.endsAt),
    }], { session });
    const r = await step(session, doc._id, {}, {}, () => ({ type: 'status_changed', data: { from: null, to: 'requested' }, audience: everyone(), actor: actorOf(user) }));
    return { order: r.order, events: [r.event] };
  });
  return finish(result, user);
}

async function transition(orderId, to, user) {
  const cur = await AgencyOrder.findById(orderId).lean();
  if (!cur) throw AppError.notFound('Order');
  if (user.role === 'customer') {
    if (String(cur.customer) !== String(user._id)) throw AppError.forbidden('You cannot access this order');
    if (to !== 'cancelled') throw AppError.forbidden('Customers can only cancel an order');
    if (!ORDER_CUSTOMER_CANCELLABLE.includes(cur.status)) throw AppError.conflict(`A ${cur.status} order can no longer be cancelled`, 'INVALID_STATE_TRANSITION');
  } else if (user.role !== 'admin') throw AppError.forbidden();
  if (!ORDER_TRANSITIONS[cur.status].includes(to)) throw AppError.conflict(`Cannot move a ${cur.status} order to ${to}`, 'INVALID_STATE_TRANSITION');

  const guard = { status: cur.status };
  if (to === 'completed') guard.assignments = { $not: { $elemMatch: { status: 'checked_in' } } }; // nobody still on shift
  const set = { status: to, ...(to === 'completed' ? { completedAt: new Date() } : {}) };

  const result = await withTransaction(async (session) => {
    const events = [];
    const r = await step(session, orderId, guard, { $set: set }, () => ({ type: 'status_changed', data: { from: cur.status, to }, audience: everyone(), actor: actorOf(user) }));
    if (!r) return null;
    events.push(r.event);
    let { order } = r;
    if (to === 'confirmed') { const extra = await rebalanceStaffing(session, order); if (extra) { events.push(extra.event); order = extra.order; } }
    return { order, events };
  });
  if (!result) throw await stateConflict(orderId, to === 'completed' ? 'Workers are still checked in, or the order was just changed' : 'The order was changed by someone else. Refresh and try again.');
  return finish(result, user);
}

async function assignWorker(orderId, { worker, payRate }, admin) {
  const w = await User.findById(worker).lean();
  if (!w || w.role !== 'worker' || !w.active) throw AppError.invalid({ worker: 'Worker not found or not active' });
  const guard = {
    status: { $in: ['requested', 'confirmed', 'staffed', 'in_progress'] },
    'assignments.worker': { $ne: w._id },
    $expr: { $lt: [{ $size: { $filter: { input: '$assignments', cond: { $ne: ['$$this.status', 'declined'] } } } }, '$headcount'] },
  };
  const result = await withTransaction(async (session) => {
    const r = await step(session, orderId, guard, { $push: { assignments: { worker: w._id, payRate, status: 'assigned', assignedAt: new Date() } } },
      () => ({ type: 'worker_assigned', data: { worker: { _id: String(w._id), name: w.name }, payRate }, audience: onlyWorker(w._id), actor: actorOf(admin) }));
    return r && { order: r.order, events: [r.event] };
  });
  if (!result) {
    const cur = await AgencyOrder.findById(orderId).lean();
    if (!cur) throw AppError.notFound('Order');
    if (cur.assignments.some((a) => String(a.worker) === String(w._id))) throw AppError.conflict('This worker is already on the order', 'ALREADY_ASSIGNED');
    if (['completed', 'cancelled'].includes(cur.status)) throw AppError.conflict(`The order is ${cur.status}`, 'ORDER_CLOSED');
    throw AppError.conflict('Every position already has a worker', 'ORDER_FULL');
  }
  return finish(result, admin);
}

async function removeWorker(orderId, workerId, admin) {
  const w = await User.findById(workerId).select('name').lean();
  const guard = { assignments: { $elemMatch: { worker: workerId, status: { $in: ['assigned', 'accepted', 'declined'] } } } };
  const result = await withTransaction(async (session) => {
    const events = [];
    const r = await step(session, orderId, guard, { $pull: { assignments: { worker: workerId } } },
      () => ({ type: 'worker_removed', data: { worker: { _id: String(workerId), name: w && w.name } }, audience: onlyWorker(workerId), actor: actorOf(admin) }));
    if (!r) return null;
    events.push(r.event);
    let { order } = r;
    const extra = await rebalanceStaffing(session, order);
    if (extra) { events.push(extra.event); order = extra.order; }
    return { order, events };
  });
  if (!result) throw await stateConflict(orderId, 'That worker is not on this order (or has already started their shift)', 'NOT_ASSIGNED');
  return finish(result, admin, { revoked: [{ worker: String(workerId), reason: 'removed' }] });
}

async function workerAction(orderId, action, user) {
  const cur = await AgencyOrder.findById(orderId).lean();
  if (!cur) throw AppError.notFound('Order');
  const mine = cur.assignments.find((a) => String(a.worker) === String(user._id));
  if (!mine) throw AppError.forbidden('You are not assigned to this order');
  const now = new Date();
  const me = { _id: String(user._id), name: user.name };
  const mineWith = (status) => ({ assignments: { $elemMatch: { worker: user._id, status } } });
  const audience = onlyWorker(user._id);
  const actor = actorOf(user);
  let guard; let set; let build; let revoke = null;

  if (action === 'accept') {
    guard = { ...mineWith('assigned'), status: { $in: openStatuses } };
    set = { 'assignments.$.status': 'accepted', 'assignments.$.respondedAt': now };
    build = () => ({ type: 'worker_responded', data: { worker: me, response: 'accepted' }, audience, actor });
  } else if (action === 'decline') {
    guard = { ...mineWith({ $in: ['assigned', 'accepted'] }), status: { $in: openStatuses } };
    set = { 'assignments.$.status': 'declined', 'assignments.$.respondedAt': now };
    build = () => ({ type: 'worker_responded', data: { worker: me, response: 'declined' }, audience, actor });
    revoke = { worker: String(user._id), reason: 'declined' };
  } else if (action === 'check_in') {
    guard = { ...mineWith('accepted'), status: 'in_progress' };
    set = { 'assignments.$.status': 'checked_in', 'assignments.$.checkedInAt': now };
    build = () => ({ type: 'worker_checked_in', data: { worker: me, at: now }, audience, actor });
  } else {
    if (mine.status !== 'checked_in') throw AppError.conflict('You are not checked in', 'INVALID_STATE');
    const hours = Math.round(((now - mine.checkedInAt) / 36e5) * 100) / 100;
    guard = { ...mineWith('checked_in'), status: 'in_progress' };
    set = { 'assignments.$.status': 'checked_out', 'assignments.$.checkedOutAt': now, 'assignments.$.hours': hours };
    build = () => ({ type: 'worker_checked_out', data: { worker: me, at: now, hours }, audience, actor });
  }

  const result = await withTransaction(async (session) => {
    const events = [];
    const r = await step(session, orderId, guard, { $set: set }, build);
    if (!r) return null;
    events.push(r.event);
    let { order } = r;
    if (action === 'accept' || action === 'decline') { const extra = await rebalanceStaffing(session, order); if (extra) { events.push(extra.event); order = extra.order; } }
    return { order, events };
  });
  if (!result) throw await stateConflict(orderId, `You can't ${action.replace('_', ' ')} right now`, 'INVALID_STATE');
  return finish(result, user, { revoked: revoke ? [revoke] : [] });
}

async function addNote(orderId, text, admin) {
  const result = await withTransaction(async (session) => {
    const r = await step(session, orderId, {}, {}, () => ({ type: 'note_added', data: { text }, audience: everyone(), actor: actorOf(admin) }));
    return r && { order: r.order, events: [r.event] };
  });
  if (!result) throw AppError.notFound('Order');
  return finish(result, admin);
}

module.exports = { canAccess, getOrder, listOrders, listWorkers, listEvents, replayEvents, createOrder, transition, assignWorker, removeWorker, workerAction, addNote };
