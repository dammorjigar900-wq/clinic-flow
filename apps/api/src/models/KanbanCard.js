'use strict';
const { Schema, model } = require('mongoose');
const { PRIORITIES, CLINIC_BRANCHES, KANBAN_LIMITS: K, PATTERNS } = require('@ckn/shared');

const cardSchema = new Schema({
  board: { type: Schema.Types.ObjectId, ref: 'Board', required: true },
  lane: { type: Schema.Types.ObjectId, required: true },   // Board.lanes._id
  column: { type: Schema.Types.ObjectId, required: true }, // Board.columns._id
  title: { type: String, required: true, trim: true, maxlength: K.TITLE_MAX },
  description: { type: String, trim: true, maxlength: K.DESC_MAX },
  patientCode: { type: String, required: true, uppercase: true, trim: true, match: [PATTERNS.PATIENT_CODE, 'Patient code must look like PT-10234'] }, // a code, never patient names/PHI
  assignee: { type: String, trim: true, maxlength: 80 },
  priority: { type: String, enum: PRIORITIES, default: 'normal' },
  branch: { type: String, enum: CLINIC_BRANCHES, required: true },
  // Fractional rank inside a (lane, column) cell. Moving a card writes ONE document (midpoint of its
  // neighbours) instead of renumbering the list.
  position: { type: Number, required: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true }); // concurrent moves/edits => stale version => 409

cardSchema.set('toJSON', { transform: (_d, ret) => { ret.version = ret.__v; delete ret.__v; return ret; } });

// One cell's list in display order; the trailing _id makes the sort total so cursors never skip rows.
cardSchema.index({ board: 1, lane: 1, column: 1, position: 1, _id: 1 });
cardSchema.index({ board: 1, column: 1 }); // WIP counts

module.exports = model('KanbanCard', cardSchema);
