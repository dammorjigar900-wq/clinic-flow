'use strict';
const { ASSIGNMENT_COMMITTED } = require('@ckn/shared');

const idOf = (v) => String(v && v._id ? v._id : v);
const filledOf = (assignments) => assignments.filter((a) => ASSIGNMENT_COMMITTED.includes(a.status)).length;

/**
 * Role-specific snapshot of an order (REST responses). Same shape the live events patch on the client.
 *   admin    : everything
 *   customer : no worker pay rates
 *   worker   : no bill rate, and ONLY their own assignment
 * `order` must have customer and assignments.worker populated with { _id, name }.
 */
function toOrderView(order, role, userId) {
  const all = order.assignments.map((a) => ({
    worker: { _id: idOf(a.worker), name: a.worker && a.worker.name }, status: a.status, payRate: a.payRate,
    assignedAt: a.assignedAt, respondedAt: a.respondedAt, checkedInAt: a.checkedInAt, checkedOutAt: a.checkedOutAt, hours: a.hours,
  }));
  let assignments = all;
  if (role === 'customer') assignments = all.map(({ payRate, ...rest }) => rest);
  if (role === 'worker') assignments = all.filter((a) => a.worker._id === String(userId));
  const view = {
    _id: idOf(order._id), title: order.title, description: order.description, location: order.location,
    headcount: order.headcount, status: order.status, startsAt: order.startsAt, endsAt: order.endsAt,
    customer: { _id: idOf(order.customer), name: order.customer && order.customer.name },
    filled: filledOf(order.assignments), assignments, seq: order.eventSeq,
    staffedAt: order.staffedAt, completedAt: order.completedAt, createdAt: order.createdAt, updatedAt: order.updatedAt,
  };
  if (role === 'admin' || role === 'customer') view.billRate = order.billRate;
  return view;
}

/** Lightweight row for lists: no assignments array (no worker names to populate), just the counts a row shows. */
function toOrderSummary(order, role) {
  const row = {
    _id: idOf(order._id), title: order.title, location: order.location, headcount: order.headcount, status: order.status,
    startsAt: order.startsAt, endsAt: order.endsAt, customer: { _id: idOf(order.customer), name: order.customer && order.customer.name },
    filled: filledOf(order.assignments), seq: order.eventSeq, createdAt: order.createdAt,
  };
  if (role === 'admin' || role === 'customer') row.billRate = order.billRate;
  return row;
}

/** What one role may see inside an event payload (pay rates are for admins and the worker concerned only). */
function sanitizeEvent(ev, role) {
  const data = { ...(ev.data || {}) };
  if (role === 'customer') delete data.payRate;
  return { seq: ev.seq, type: ev.type, data, actor: ev.actor ? { name: ev.actor.name, role: ev.actor.role } : null, createdAt: ev.createdAt };
}

/** Placeholder for an event this viewer may not read: keeps their sequence contiguous without leaking anything. */
const redactEvent = (ev) => ({ seq: ev.seq, type: 'redacted', data: null, actor: null, createdAt: ev.createdAt });

module.exports = { toOrderSummary, toOrderView, sanitizeEvent, redactEvent, filledOf, idOf };
