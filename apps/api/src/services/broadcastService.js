'use strict';
const Broadcast = require('../models/Broadcast');
const Counter = require('../models/Counter');
const { paginate } = require('../utils/cursor');
const publisher = require('../realtime/publish');
const { REALTIME } = require('@ckn/shared');

// Which audiences a role belongs to.
const AUDIENCES = { admin: ['all', 'customers', 'staff'], customer: ['all', 'customers'], worker: ['all', 'staff'] };
const audiencesFor = (role) => AUDIENCES[role] || ['all'];
const payload = (b) => ({ seq: b.seq, title: b.title, body: b.body, audience: b.audience, severity: b.severity, createdByName: b.createdByName, createdAt: b.createdAt });

async function create(body, admin) {
  const seq = await Counter.next('broadcast'); // atomic: no two broadcasts share a seq
  const b = await Broadcast.create({ seq, title: body.title, body: body.body, audience: body.audience, severity: body.severity, createdBy: admin._id, createdByName: admin.name });
  publisher.publishBroadcast(b);
  return payload(b);
}

async function list(user, { cursor, limit }) {
  const page = await paginate(Broadcast, { audience: { $in: audiencesFor(user.role) } }, { field: 'createdAt', dir: -1, limit, cursor, isDate: true });
  page.data = page.data.map(payload);
  return page;
}

/**
 * Missed-broadcast recovery. First ever connection (lastSeq null) just learns the current position so it is not
 * flooded with history; afterwards it receives what it missed (newest REALTIME.BROADCAST_REPLAY at most).
 */
async function missedFor(user, lastSeq) {
  const top = await Broadcast.findOne().sort({ seq: -1 }).select('seq').lean();
  const latestSeq = top ? top.seq : 0;
  if (lastSeq === null) return { broadcasts: [], latestSeq };
  const rows = await Broadcast.find({ seq: { $gt: lastSeq }, audience: { $in: audiencesFor(user.role) } })
    .sort({ seq: -1 }).limit(REALTIME.BROADCAST_REPLAY).lean();
  return { broadcasts: rows.reverse().map(payload), latestSeq };
}

module.exports = { create, list, missedFor };
