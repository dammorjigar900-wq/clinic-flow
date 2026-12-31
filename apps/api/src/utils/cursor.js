'use strict';
const mongoose = require('mongoose');
const AppError = require('./AppError');

/**
 * Server-side cursor (keyset) pagination.
 * Sorts by (field, _id) in one direction and encodes the last row's key into an opaque cursor,
 * so pages stay stable and fast no matter how deep the client scrolls (no skip/offset), and
 * rows being inserted or moved elsewhere never cause duplicates or gaps in what is left to load.
 */
const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

function decode(cursor) {
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (c && c.v !== undefined && mongoose.isValidObjectId(c.id)) return c;
  } catch { /* fall through */ }
  throw AppError.badRequest('Cursor is invalid', 'INVALID_CURSOR');
}

async function paginate(Model, filter, { field, dir = 1, limit, cursor, isDate = false, project, populate }) {
  const cmp = dir === 1 ? '$gt' : '$lt';
  const query = { ...filter };
  if (cursor) {
    const c = decode(cursor);
    const value = isDate ? new Date(c.v) : c.v;
    const id = new mongoose.Types.ObjectId(c.id);
    query.$and = [...(filter.$and || []), { $or: [{ [field]: { [cmp]: value } }, { [field]: value, _id: { [cmp]: id } }] }];
  }
  let q = Model.find(query).sort({ [field]: dir, _id: dir }).limit(limit + 1);
  if (project) q = q.select(project);
  if (populate) q = q.populate(populate);
  const rows = await q.lean();
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const last = data[data.length - 1];
  const nextCursor = hasMore
    ? encode({ v: last[field] instanceof Date ? last[field].toISOString() : last[field], id: String(last._id) })
    : null;
  return { data, meta: { limit, hasMore, nextCursor } };
}

module.exports = { paginate, encode, decode };
