'use strict';
const { Schema, model } = require('mongoose');
const { BROADCAST_AUDIENCES, BROADCAST_SEVERITIES } = require('@ckn/shared');

/** Admin announcement. `seq` is a global atomic counter so clients can ask for "everything after N" after reconnecting. */
const broadcastSchema = new Schema({
  seq: { type: Number, required: true, unique: true },
  title: { type: String, required: true, trim: true, maxlength: 80 },
  body: { type: String, required: true, trim: true, maxlength: 500 },
  audience: { type: String, enum: BROADCAST_AUDIENCES, required: true },
  severity: { type: String, enum: BROADCAST_SEVERITIES, default: 'info' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  createdByName: { type: String, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

broadcastSchema.index({ createdAt: -1, _id: -1 });

module.exports = model('Broadcast', broadcastSchema);
