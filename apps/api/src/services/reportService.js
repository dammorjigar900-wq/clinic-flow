'use strict';
/**
 * Every report here is ONE MongoDB aggregation pipeline. Filtering, grouping, joining, sorting, rounding and totals
 * all happen inside the database; Node only passes parameters in and hands the result back. (A test enforces that
 * this file contains no in-memory filter/reduce/sort.)
 * Role scoping is part of the pipeline too: a worker's $match pins their own id, a customer's pins their own orders,
 * and customers get a $project that never includes pay rates, cost or margin.
 */
const AgencyOrder = require('../models/AgencyOrder');
const User = require('../models/User');
const { oid } = require('./eventQueries');
const { ASSIGNMENT_COMMITTED } = require('@ckn/shared');

const DAY = 24 * 60 * 60 * 1000;

/** Inclusive calendar days in; [start, end) timestamps out. Default: the last 30 days. */
function range({ from, to }) {
  const end = to ? new Date(Date.parse(`${to}T00:00:00Z`) + DAY) : new Date(Math.floor(Date.now() / DAY) * DAY + DAY);
  const start = from ? new Date(`${from}T00:00:00Z`) : new Date(end.getTime() - 30 * DAY);
  return { start, end };
}

const usersColl = () => User.collection.name;
const round2 = (expr) => ({ $round: [expr, 2] });

/** Payroll: hours and gross pay per worker (checked-out shifts in range). Admin sees everyone, a worker only themself. */
async function payroll(user, query) {
  const { start, end } = range(query);
  const who = user.role === 'worker' ? { 'assignments.worker': oid(user._id) } : {};
  const done = { 'assignments.status': 'checked_out', 'assignments.checkedOutAt': { $gte: start, $lt: end } };
  const [res] = await AgencyOrder.aggregate([
    { $match: { assignments: { $elemMatch: { status: 'checked_out', checkedOutAt: { $gte: start, $lt: end } } } } }, // both index bounds apply
    { $project: { assignments: 1 } },
    { $unwind: '$assignments' },
    { $match: { ...done, ...who } },
    { $group: {
      _id: '$assignments.worker', orders: { $addToSet: '$_id' }, shifts: { $sum: 1 },
      hours: { $sum: '$assignments.hours' }, gross: { $sum: { $multiply: ['$assignments.hours', '$assignments.payRate'] } },
    } },
    { $lookup: { from: usersColl(), localField: '_id', foreignField: '_id', as: 'w' } },
    { $unwind: '$w' },
    { $project: { _id: 0, workerId: { $toString: '$_id' }, name: '$w.name', shifts: 1, orders: { $size: '$orders' }, hours: round2('$hours'), gross: round2('$gross') } },
    { $facet: {
      rows: [{ $sort: { gross: -1, name: 1 } }, { $limit: 500 }],
      totals: [{ $group: { _id: null, workers: { $sum: 1 }, shifts: { $sum: '$shifts' }, hours: { $sum: '$hours' }, gross: { $sum: '$gross' } } },
        { $project: { _id: 0, workers: 1, shifts: 1, hours: round2('$hours'), gross: round2('$gross') } }],
    } },
  ]);
  return { data: res.rows, totals: res.totals[0] || { workers: 0, shifts: 0, hours: 0, gross: 0 }, range: { from: start, to: end } };
}

/** Billing: hours and amount billable per customer. Admin also sees cost and margin; a customer sees only their own billable. */
async function billing(user, query) {
  const { start, end } = range(query);
  const admin = user.role === 'admin';
  const own = admin ? {} : { customer: oid(user._id) };
  const done = { 'assignments.status': 'checked_out', 'assignments.checkedOutAt': { $gte: start, $lt: end } };
  const [res] = await AgencyOrder.aggregate([
    { $match: { ...own, assignments: { $elemMatch: { status: 'checked_out', checkedOutAt: { $gte: start, $lt: end } } } } },
    { $project: { customer: 1, billRate: 1, assignments: 1 } },
    { $unwind: '$assignments' },
    { $match: done },
    { $group: {
      _id: '$customer', orders: { $addToSet: '$_id' }, hours: { $sum: '$assignments.hours' },
      billable: { $sum: { $multiply: ['$assignments.hours', '$billRate'] } },
      cost: { $sum: { $multiply: ['$assignments.hours', '$assignments.payRate'] } },
    } },
    { $lookup: { from: usersColl(), localField: '_id', foreignField: '_id', as: 'c' } },
    { $unwind: '$c' },
    { $project: {
      _id: 0, customerId: { $toString: '$_id' }, name: '$c.name', orders: { $size: '$orders' }, hours: round2('$hours'), billable: round2('$billable'),
      ...(admin ? { cost: round2('$cost'), margin: round2({ $subtract: ['$billable', '$cost'] }) } : {}),
    } },
    { $facet: {
      rows: [{ $sort: { billable: -1, name: 1 } }, { $limit: 500 }],
      totals: [
        { $group: { _id: null, customers: { $sum: 1 }, orders: { $sum: '$orders' }, hours: { $sum: '$hours' }, billable: { $sum: '$billable' }, ...(admin ? { cost: { $sum: '$cost' }, margin: { $sum: '$margin' } } : {}) } },
        { $project: { _id: 0, customers: 1, orders: 1, hours: round2('$hours'), billable: round2('$billable'), ...(admin ? { cost: round2('$cost'), margin: round2('$margin') } : {}) } },
      ],
    } },
  ]);
  const zero = { customers: 0, orders: 0, hours: 0, billable: 0, ...(admin ? { cost: 0, margin: 0 } : {}) };
  return { data: res.rows, totals: res.totals[0] || zero, range: { from: start, to: end } };
}

/** Pipeline health for orders created in range: counts per status, how full active orders are, time to staff. */
async function pipeline(user, query) {
  const { start, end } = range(query);
  const own = user.role === 'admin' ? {} : { customer: oid(user._id) };
  const [res] = await AgencyOrder.aggregate([
    { $match: { ...own, createdAt: { $gte: start, $lt: end } } },
    { $facet: {
      byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }, { $project: { _id: 0, status: '$_id', count: 1 } }, { $sort: { count: -1, status: 1 } }],
      fill: [
        { $match: { status: { $in: ['requested', 'confirmed', 'staffed', 'in_progress'] } } },
        { $project: { headcount: 1, filled: { $size: { $filter: { input: '$assignments', cond: { $in: ['$$this.status', ASSIGNMENT_COMMITTED] } } } } } },
        { $group: { _id: null, orders: { $sum: 1 }, headcount: { $sum: '$headcount' }, filled: { $sum: '$filled' } } },
        { $project: { _id: 0, orders: 1, headcount: 1, filled: 1, fillRatePct: { $round: [{ $multiply: [100, { $divide: ['$filled', { $max: ['$headcount', 1] }] }] }, 1] } } },
      ],
      timeToStaff: [
        { $match: { staffedAt: { $exists: true } } },
        { $project: { hours: { $divide: [{ $subtract: ['$staffedAt', '$createdAt'] }, 3600000] } } },
        { $group: { _id: null, orders: { $sum: 1 }, avgHours: { $avg: '$hours' } } },
        { $project: { _id: 0, orders: 1, avgHours: round2('$avgHours') } },
      ],
    } },
    { $project: { byStatus: 1, fill: { $arrayElemAt: ['$fill', 0] }, timeToStaff: { $arrayElemAt: ['$timeToStaff', 0] } } },
  ]);
  return {
    data: { byStatus: res.byStatus, fill: res.fill || { orders: 0, headcount: 0, filled: 0, fillRatePct: 0 }, timeToStaff: res.timeToStaff || { orders: 0, avgHours: 0 } },
    range: { from: start, to: end },
  };
}

module.exports = { payroll, billing, pipeline };
