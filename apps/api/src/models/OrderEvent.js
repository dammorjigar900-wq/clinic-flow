'use strict';
const { Schema, model } = require('mongoose');
const { ORDER_EVENT_TYPES } = require('@ckn/shared');

/**
 * Durable per-order event log. (order, seq) is unique and seq is allocated in the SAME transaction that changes the
 * order, so the log has no gaps and a reconnecting client can ask for "everything after seq N".
 */
const eventSchema = new Schema({
  order: { type: Schema.Types.ObjectId, ref: 'AgencyOrder', required: true },
  seq: { type: Number, required: true, min: 1 },
  type: { type: String, enum: ORDER_EVENT_TYPES, required: true },
  data: { type: Schema.Types.Mixed, default: {} },
  // Who may see the payload. Everyone else receives an empty placeholder with the same seq (keeps their sequence contiguous).
  audience: {
    roles: { type: [String], default: [] },
    users: { type: [Schema.Types.ObjectId], default: [] },
  },
  actor: { _id: String, name: String, role: String },
}, { timestamps: { createdAt: true, updatedAt: false } });

eventSchema.index({ order: 1, seq: 1 }, { unique: true });

module.exports = model('OrderEvent', eventSchema);
