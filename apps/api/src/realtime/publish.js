'use strict';
const bus = require('./bus');
const rooms = require('./rooms');
const { sanitizeEvent, redactEvent } = require('./views');

const EVENT = 'order:event';

function emitOrderEvent(io, orderId, ev) {
  const r = rooms.order(orderId);
  const roles = new Set(ev.audience.roles);
  const users = ev.audience.users.map(String);
  const withId = (payload) => ({ orderId: String(orderId), ...payload });

  io.to(r.admin).emit(EVENT, withId(roles.has('admin') ? sanitizeEvent(ev, 'admin') : redactEvent(ev)));
  io.to(r.customer).emit(EVENT, withId(roles.has('customer') ? sanitizeEvent(ev, 'customer') : redactEvent(ev)));
  if (roles.has('worker')) {
    io.to(r.worker).emit(EVENT, withId(sanitizeEvent(ev, 'worker')));
  } else {
    users.forEach((u) => io.to(r.user(u)).emit(EVENT, withId(sanitizeEvent(ev, 'worker'))));
    const others = users.length ? io.to(r.worker).except(users.map((u) => r.user(u))) : io.to(r.worker);
    others.emit(EVENT, withId(redactEvent(ev)));
  }
}

/** Lightweight row update for dashboards (order lists): admins, the customer and the assigned workers. */
function emitSummary(io, order, { removedWorkers = [] } = {}) {
  const summary = { orderId: String(order._id), title: order.title, status: order.status, headcount: order.headcount, filled: order.filled, seq: order.eventSeq, updatedAt: new Date() };
  io.to(rooms.role('admin')).to(rooms.user(order.customer)).emit('order:summary', summary);
  order.assignments.forEach((a) => io.to(rooms.user(a.worker)).emit('order:summary', summary));
  removedWorkers.forEach((w) => io.to(rooms.user(w)).emit('order:summary', { ...summary, removed: true }));
}

/** Take a worker out of an order's rooms (removed, declined) and tell their tabs. */
function revokeAccess(io, orderId, userId, reason) {
  const r = rooms.order(orderId);
  io.to(rooms.user(userId)).emit('order:access_revoked', { orderId: String(orderId), reason });
  io.in(rooms.user(userId)).socketsLeave([r.base, r.worker, r.user(userId)]);
}

/**
 * Called AFTER the database transaction has committed. If the process dies between commit and emit nothing is lost:
 * the events are in MongoDB and clients fetch them on reconnect.
 */
function publish(orderView, events, { revoked = [] } = {}) {
  const io = bus.get();
  if (!io) return;
  events.forEach((ev) => emitOrderEvent(io, orderView._id, ev));
  emitSummary(io, orderView, { removedWorkers: revoked.map((x) => x.worker) });
  revoked.forEach((x) => revokeAccess(io, orderView._id, x.worker, x.reason));
}

function publishBroadcast(b) {
  const io = bus.get();
  if (!io) return;
  const payload = { seq: b.seq, title: b.title, body: b.body, audience: b.audience, severity: b.severity, createdByName: b.createdByName, createdAt: b.createdAt };
  if (b.audience === 'all') io.emit('broadcast:new', payload);
  else io.to(rooms.role(b.audience === 'customers' ? 'customer' : 'worker')).to(rooms.role('admin')).emit('broadcast:new', payload);
}

module.exports = { publish, publishBroadcast, emitOrderEvent };
