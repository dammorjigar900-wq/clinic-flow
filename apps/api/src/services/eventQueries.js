'use strict';
const mongoose = require('mongoose');

const oid = (v) => new mongoose.Types.ObjectId(String(v));

/**
 * Aggregation that reads an order's event log AS A SPECIFIC VIEWER: events the viewer may not see come back as
 * { type: 'redacted', data: null } with the same seq, decided by MongoDB itself (never filtered in Node).
 */
function visibleEventsPipeline({ orderId, role, userId, match = {}, sort = 1, limit }) {
  const visible = role === 'admin'
    ? { $literal: true }
    : { $or: [{ $in: [role, '$audience.roles'] }, { $in: [oid(userId), '$audience.users'] }] };
  return [
    { $match: { order: oid(orderId), ...match } },
    { $sort: { seq: sort } },
    { $limit: limit },
    { $addFields: { vis: visible } },
    { $project: {
      _id: 0, seq: 1, createdAt: 1,
      type: { $cond: ['$vis', '$type', 'redacted'] },
      data: { $cond: ['$vis', '$data', null] },
      actor: { $cond: ['$vis', '$actor', null] },
    } },
  ];
}

module.exports = { visibleEventsPipeline, oid };
