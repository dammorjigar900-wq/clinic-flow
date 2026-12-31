'use strict';
const mongoose = require('mongoose');
const Board = require('../models/Board');
const KanbanCard = require('../models/KanbanCard');
const KanbanActivity = require('../models/KanbanActivity');
const AppError = require('../utils/AppError');
const { paginate } = require('../utils/cursor');

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const GAP = 1000;
const MIN_GAP = 1e-6;

async function loadBoard(id) {
  const board = await Board.findById(id);
  if (!board) throw AppError.notFound('Board');
  return board;
}

/** Aggregation: { [columnId]: { total, lanes: { [laneId]: n } } } -- drives WIP badges & swimlane cell counts. */
async function boardCounts(boardId) {
  const rows = await KanbanCard.aggregate([
    { $match: { board: oid(boardId) } },
    { $group: { _id: { column: '$column', lane: '$lane' }, n: { $sum: 1 } } },
  ]);
  const counts = {};
  for (const r of rows) {
    const c = String(r._id.column);
    counts[c] = counts[c] || { total: 0, lanes: {} };
    counts[c].total += r.n;
    counts[c].lanes[String(r._id.lane)] = r.n;
  }
  return counts;
}

const countIn = (counts, columnId) => (counts[String(columnId)] ? counts[String(columnId)].total : 0);

function wipWarnings(board, counts, columnIds) {
  const out = [];
  for (const cid of columnIds) {
    const col = board.columns.id(cid);
    const count = countIn(counts, cid);
    if (col && col.wipLimit > 0 && count > col.wipLimit) {
      out.push({ code: 'WIP_LIMIT_EXCEEDED', column: String(col._id), columnName: col.name, count, limit: col.wipLimit });
    }
  }
  return out;
}

function assertPlace(board, lane, column) {
  const errors = {};
  if (!board.lanes.id(lane)) errors.lane = 'Swimlane does not belong to this board';
  if (!board.columns.id(column)) errors.column = 'Column does not belong to this board';
  if (Object.keys(errors).length) throw AppError.invalid(errors);
}

/** Hard WIP mode: refuse a card that would push a column past its limit. */
async function assertWipRoom(board, columnId, excludeCardId) {
  if (board.wipMode !== 'hard') return;
  const col = board.columns.id(columnId);
  if (!col || col.wipLimit <= 0) return;
  const filter = { board: board._id, column: col._id };
  if (excludeCardId) filter._id = { $ne: excludeCardId };
  const count = await KanbanCard.countDocuments(filter);
  if (count >= col.wipLimit) {
    throw AppError.conflict(`"${col.name}" is at its WIP limit of ${col.wipLimit}. Finish or move a card first.`, 'WIP_LIMIT_REACHED');
  }
}

async function log(board, card, type, { from, to, note } = {}, user) {
  const name = (p) => p && ({ lane: board.lanes.id(p.lane)?.name, column: board.columns.id(p.column)?.name });
  await KanbanActivity.create({
    board: board._id, card: card._id, cardTitle: card.title, type,
    from: name(from), to: name(to), note, by: user._id, byName: user.name,
  });
}

/* ------------------------------ boards ------------------------------ */
async function listBoards({ cursor, limit }) {
  const page = await paginate(Board, {}, { field: 'createdAt', dir: -1, limit, cursor, isDate: true });
  const ids = page.data.map((b) => b._id);
  const totals = await KanbanCard.aggregate([{ $match: { board: { $in: ids } } }, { $group: { _id: '$board', n: { $sum: 1 } } }]);
  const byBoard = new Map(totals.map((t) => [String(t._id), t.n]));
  page.data = page.data.map((b) => ({ ...b, cardCount: byBoard.get(String(b._id)) || 0 }));
  return page;
}

async function createBoard(body, user) {
  return Board.create({ ...body, createdBy: user._id });
}

async function getBoard(id) {
  const board = await loadBoard(id);
  return { board, counts: await boardCounts(id) };
}

async function updateColumn(boardId, columnId, body) {
  const board = await loadBoard(boardId);
  const col = board.columns.id(columnId);
  if (!col) throw AppError.notFound('Column');
  if (body.name !== undefined) col.name = body.name;
  if (body.wipLimit !== undefined) col.wipLimit = body.wipLimit;
  await board.save();
  return { board, counts: await boardCounts(boardId) };
}

async function updateSettings(boardId, { wipMode }) {
  const board = await loadBoard(boardId);
  board.wipMode = wipMode;
  await board.save();
  return { board, counts: await boardCounts(boardId) };
}

/* ------------------------------ cards ------------------------------- */
async function listCards(boardId, { lane, column, cursor, limit }) {
  const board = await loadBoard(boardId);
  assertPlace(board, lane, column);
  return paginate(KanbanCard, { board: board._id, lane: oid(lane), column: oid(column) }, { field: 'position', dir: 1, limit, cursor });
}

async function rebalance(base) {
  const rows = await KanbanCard.find(base).sort({ position: 1, _id: 1 }).select('_id').lean();
  if (!rows.length) return;
  await KanbanCard.bulkWrite(rows.map((r, i) => ({ updateOne: { filter: { _id: r._id }, update: { $set: { position: (i + 1) * GAP } } } })), { timestamps: false });
}

/** Rank for "insert after afterCardId" (null = top). Works even when most of the list isn't loaded client-side. */
async function computePosition({ board, lane, column, afterCardId, excludeId }, retried = false) {
  const base = { board, lane: oid(lane), column: oid(column), ...(excludeId ? { _id: { $ne: excludeId } } : {}) };
  if (!afterCardId) {
    const first = await KanbanCard.findOne(base).sort({ position: 1, _id: 1 }).select('position').lean();
    return first ? first.position - GAP : GAP;
  }
  const after = await KanbanCard.findOne({ ...base, _id: afterCardId }).select('position').lean();
  if (!after) throw AppError.invalid({ afterCardId: 'Reference card is not in the target list' });
  const next = await KanbanCard.findOne({ ...base, _id: { $ne: after._id }, position: { $gt: after.position } }).sort({ position: 1, _id: 1 }).select('position').lean();
  if (!next) return after.position + GAP;
  if (next.position - after.position < MIN_GAP && !retried) {
    await rebalance(base);
    return computePosition({ board, lane, column, afterCardId, excludeId }, true);
  }
  return (after.position + next.position) / 2;
}

async function createCard(boardId, body, user) {
  const board = await loadBoard(boardId);
  assertPlace(board, body.lane, body.column);
  await assertWipRoom(board, body.column);
  const last = await KanbanCard.findOne({ board: board._id, lane: oid(body.lane), column: oid(body.column) })
    .sort({ position: -1, _id: -1 }).select('position').lean();
  const card = await KanbanCard.create({ ...body, board: board._id, position: last ? last.position + GAP : GAP, createdBy: user._id });
  await log(board, card, 'created', { to: { lane: card.lane, column: card.column } }, user);
  const counts = await boardCounts(boardId);
  return { card, counts, warnings: wipWarnings(board, counts, [card.column]) };
}

async function updateCard(id, { version, ...fields }, user) {
  const card = await KanbanCard.findById(id);
  if (!card) throw AppError.notFound('Card');
  if (version !== undefined && card.__v !== version) throw AppError.conflict('This card was changed by someone else. Reload and try again.', 'STALE_CARD');
  const changed = Object.keys(fields).filter((k) => fields[k] !== undefined && String(fields[k]) !== String(card[k] ?? ''));
  changed.forEach((k) => { card[k] = fields[k]; });
  await card.save();
  const board = await loadBoard(card.board);
  if (changed.length) await log(board, card, 'updated', { note: `Changed ${changed.join(', ')}` }, user);
  return { card };
}

async function moveCard(id, { lane, column, afterCardId, version }, user) {
  const card = await KanbanCard.findById(id);
  if (!card) throw AppError.notFound('Card');
  const board = await loadBoard(card.board);
  assertPlace(board, lane, column);
  if (version !== undefined && card.__v !== version) throw AppError.conflict('This card was changed by someone else. Reload and try again.', 'STALE_CARD');
  if (afterCardId && String(afterCardId) === String(card._id)) throw AppError.invalid({ afterCardId: 'A card cannot be placed after itself' });

  const changedColumn = String(card.column) !== String(column);
  if (changedColumn) await assertWipRoom(board, column, card._id);

  const from = { lane: card.lane, column: card.column };
  card.position = await computePosition({ board: board._id, lane, column, afterCardId, excludeId: card._id });
  card.lane = lane;
  card.column = column;
  await card.save();

  if (String(from.lane) !== String(lane) || changedColumn) await log(board, card, 'moved', { from, to: { lane, column } }, user);
  const counts = await boardCounts(board._id);
  return { card, counts, warnings: wipWarnings(board, counts, [column]) };
}

async function deleteCard(id, user) {
  const card = await KanbanCard.findById(id);
  if (!card) throw AppError.notFound('Card');
  const board = await loadBoard(card.board);
  await card.deleteOne();
  await log(board, card, 'deleted', { from: { lane: card.lane, column: card.column } }, user);
  return { counts: await boardCounts(board._id) };
}

async function listActivity(boardId, { cursor, limit }) {
  await loadBoard(boardId);
  return paginate(KanbanActivity, { board: oid(boardId) }, { field: 'createdAt', dir: -1, limit, cursor, isDate: true });
}

module.exports = {
  listBoards, createBoard, getBoard, updateColumn, updateSettings,
  listCards, createCard, updateCard, moveCard, deleteCard, listActivity, boardCounts,
};
