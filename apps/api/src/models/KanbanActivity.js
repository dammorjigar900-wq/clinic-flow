'use strict';
const { Schema, model } = require('mongoose');
const { ACTIVITY_TYPES } = require('@ckn/shared');

const place = new Schema({ lane: String, column: String }, { _id: false });

/** Append-only audit trail (unbounded, so a separate collection, read with cursor pagination). */
const activitySchema = new Schema({
  board: { type: Schema.Types.ObjectId, ref: 'Board', required: true },
  card: { type: Schema.Types.ObjectId, required: true },
  cardTitle: { type: String, required: true }, // snapshot: survives card deletion
  type: { type: String, enum: ACTIVITY_TYPES, required: true },
  from: place,
  to: place,
  note: { type: String, maxlength: 300 },
  by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  byName: { type: String, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

activitySchema.index({ board: 1, createdAt: -1, _id: -1 });

module.exports = model('KanbanActivity', activitySchema);
