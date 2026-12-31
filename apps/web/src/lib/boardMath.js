/** Pure helpers: easy to unit test, no React, no network. */
export const cellKey = (laneId, columnId) => `${laneId}:${columnId}`;

/** level: none | ok | near | at | over. Never colour-only: every level also has a text label. */
export function wipStatus(limit, count) {
  if (!limit || limit <= 0) return { level: 'none', over: 0, label: 'No limit' };
  if (count > limit) return { level: 'over', over: count - limit, label: `Over limit by ${count - limit}` };
  if (count === limit) return { level: 'at', over: 0, label: 'At limit' };
  if (count >= Math.ceil(limit * 0.8)) return { level: 'near', over: 0, label: 'Near limit' };
  return { level: 'ok', over: 0, label: 'Within limit' };
}

export const columnTotal = (counts, columnId) => counts[columnId]?.total ?? 0;
export const cellCount = (counts, columnId, laneId) => counts[columnId]?.lanes?.[laneId] ?? 0;

/** Optimistic WIP counts when a card moves between (lane, column) cells. */
export function adjustCounts(counts, from, to) {
  if (from.laneId === to.laneId && from.columnId === to.columnId) return counts;
  const next = {};
  for (const [k, v] of Object.entries(counts)) next[k] = { total: v.total, lanes: { ...v.lanes } };
  const f = next[from.columnId];
  if (f) {
    f.total = Math.max(0, f.total - 1);
    f.lanes[from.laneId] = Math.max(0, (f.lanes[from.laneId] || 0) - 1);
    if (f.lanes[from.laneId] === 0) delete f.lanes[from.laneId];
    if (f.total === 0) delete next[from.columnId];
  }
  const t = (next[to.columnId] = next[to.columnId] || { total: 0, lanes: {} });
  t.total += 1;
  t.lanes[to.laneId] = (t.lanes[to.laneId] || 0) + 1;
  return next;
}

/** Would dropping `card` into `toColumnId` push that column past its WIP limit? */
export function wouldExceed(board, counts, card, toColumnId) {
  if (!board || card.column === toColumnId) return false;
  const col = board.columns.find((c) => c._id === toColumnId);
  return Boolean(col && col.wipLimit > 0 && columnTotal(counts, toColumnId) + 1 > col.wipLimit);
}

/** Insert position for a pointer drop: how many cards in the target list sit above the dragged card's centre. */
export function dropIndexFromRects(centerY, rects) {
  return rects.filter((r) => r.top + r.height / 2 < centerY).length;
}
