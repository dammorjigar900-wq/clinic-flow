'use strict';
const { Schema, model } = require('mongoose');

/** Remembers the response to a request carrying an Idempotency-Key, so a retry (e.g. the offline queue replaying) never repeats the action. */
const schema = new Schema({
  _id: String,                                 // `${userId}:${key}`
  method: String,
  path: String,
  state: { type: String, enum: ['processing', 'done'], default: 'processing' },
  status: Number,
  body: Schema.Types.Mixed,
  createdAt: { type: Date, default: Date.now, expires: 24 * 60 * 60 }, // TTL index: forgotten after 24 h
}, { versionKey: false });

module.exports = model('IdempotencyKey', schema);
