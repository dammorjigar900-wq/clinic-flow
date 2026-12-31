'use strict';
const { Schema, model } = require('mongoose');
const { WIP_MODES, KANBAN_LIMITS: K, PATTERNS } = require('@ckn/shared');

/**
 * EMBEDDED columns + lanes: a board has at most 12 of each, they are always read with the board,
 * and the UI needs the whole structure to render. Cards (unbounded) live in their own collection
 * and point at these subdocument _ids.
 */
const columnSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: K.STAGE_NAME_MAX },
  wipLimit: { type: Number, default: 0, min: 0, max: K.WIP_MAX, validate: { validator: Number.isInteger, message: 'WIP limit must be a whole number' } }, // 0 = no limit
});
const laneSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: K.STAGE_NAME_MAX },
  color: { type: String, match: [PATTERNS.HEX_COLOR, 'Colour must look like #1a73e8'] },
});

const boardSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  wipMode: { type: String, enum: WIP_MODES, default: 'soft' },
  columns: { type: [columnSchema], validate: [(v) => v.length >= K.COLUMNS_MIN && v.length <= K.COLUMNS_MAX, `A board needs ${K.COLUMNS_MIN}-${K.COLUMNS_MAX} columns`] },
  lanes: { type: [laneSchema], validate: [(v) => v.length >= 1 && v.length <= K.LANES_MAX, `A board needs 1-${K.LANES_MAX} swimlanes`] },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

boardSchema.index({ createdAt: -1, _id: -1 }); // cursor-paginated board list

module.exports = model('Board', boardSchema);
