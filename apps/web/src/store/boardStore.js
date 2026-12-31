import { create } from 'zustand';
import { kanbanApi } from '../api/kanban';
import { useUiStore } from './uiStore';
import { cellKey, adjustCounts, columnTotal, cellCount, wipStatus } from '../lib/boardMath';

export const PAGE_SIZE = 6;

const emptyCell = () => ({ ids: [], nextCursor: null, hasMore: true, status: 'idle', loadingMore: false, error: null, moreError: null });
const initial = () => ({
  boardId: null, board: null, boardStatus: 'idle', boardError: null,
  counts: {}, cards: {}, cells: {}, collapsed: {},
  dragging: null, dragOrigin: null, grabbed: null, focusedId: null, focusRequest: null,
});

const say = (m) => useUiStore.getState().announce(m);
const toast = (t) => useUiStore.getState().toast(t);
const errMsg = (e) => (e && e.message) || 'Something went wrong';
const moveQueue = new Map(); // serialises moves per card so versions never race

let loadSeq = 0;

export const useBoardStore = create((set, get) => {
  const patchCell = (key, patch) =>
    set((s) => ({ cells: { ...s.cells, [key]: { ...(s.cells[key] || emptyCell()), ...patch } } }));

  const placeOf = (s, cardId) => {
    const card = s.cards[cardId];
    const ids = (s.cells[cellKey(card.lane, card.column)] || emptyCell()).ids;
    return { laneId: card.lane, columnId: card.column, index: ids.indexOf(cardId) };
  };

  const describe = (cardId) => {
    const s = get();
    const card = s.cards[cardId];
    const col = s.board.columns.find((c) => c._id === card.column);
    const lane = s.board.lanes.find((l) => l._id === card.lane);
    const ids = (s.cells[cellKey(card.lane, card.column)] || emptyCell()).ids;
    const total = Math.max(cellCount(s.counts, card.column, card.lane), ids.length);
    return { col, lane, text: `${col.name}, ${lane.name}, position ${ids.indexOf(cardId) + 1} of ${total}` };
  };

  const wipNote = (columnId) => {
    const s = get();
    const col = s.board.columns.find((c) => c._id === columnId);
    const st = wipStatus(col.wipLimit, columnTotal(s.counts, columnId));
    return st.level === 'over' ? ` Warning: ${col.name} is over its WIP limit, ${columnTotal(s.counts, columnId)} of ${col.wipLimit}.` : '';
  };

  const mergePage = (key, res) =>
    set((s) => {
      const cell = s.cells[key] || emptyCell();
      const ids = [...cell.ids];
      const cards = { ...s.cards };
      const [laneId, columnId] = key.split(':');
      for (const c of res.data) {
        const local = s.cards[c._id];
        if (local && (local.lane !== laneId || local.column !== columnId)) continue; // moved away locally; don't resurrect
        if (!ids.includes(c._id)) ids.push(c._id);
        cards[c._id] = c;
      }
      return {
        cards,
        cells: { ...s.cells, [key]: { ...cell, ids, nextCursor: res.meta.nextCursor, hasMore: res.meta.hasMore, status: 'ready', loadingMore: false, error: null, moreError: null } },
      };
    });

  return {
    ...initial(),
    reset: () => { loadSeq++; set(initial()); },

    /* ------------------------------ loading ------------------------------ */
    loadBoard: async (id) => {
      const seq = ++loadSeq;
      set({ ...initial(), boardId: id, boardStatus: 'loading' });
      try {
        const res = await kanbanApi.getBoard(id);
        if (seq !== loadSeq) return;
        set({ board: res.data, counts: res.counts || {}, boardStatus: 'ready' });
      } catch (e) {
        if (seq !== loadSeq) return;
        set({ boardStatus: 'error', boardError: errMsg(e) });
      }
    },

    loadCell: async (laneId, columnId) => {
      const { boardId } = get();
      const key = cellKey(laneId, columnId);
      const cur = get().cells[key];
      if (cur && (cur.status === 'loading' || cur.status === 'ready')) return;
      patchCell(key, { status: 'loading', error: null });
      try {
        const res = await kanbanApi.listCards(boardId, { lane: laneId, column: columnId, limit: PAGE_SIZE });
        if (get().boardId !== boardId) return;
        mergePage(key, res);
      } catch (e) {
        if (get().boardId !== boardId) return;
        patchCell(key, { status: 'error', error: errMsg(e) });
      }
    },

    loadMore: async (laneId, columnId) => {
      const { boardId } = get();
      const key = cellKey(laneId, columnId);
      const cell = get().cells[key];
      if (!cell || cell.status !== 'ready' || !cell.hasMore || cell.loadingMore) return;
      patchCell(key, { loadingMore: true, moreError: null });
      try {
        const res = await kanbanApi.listCards(boardId, { lane: laneId, column: columnId, cursor: cell.nextCursor, limit: PAGE_SIZE });
        if (get().boardId !== boardId) return;
        mergePage(key, res);
      } catch (e) {
        if (get().boardId !== boardId) return;
        patchCell(key, { loadingMore: false, moreError: errMsg(e) });
      }
    },

    retryCell: (laneId, columnId) => {
      const key = cellKey(laneId, columnId);
      if (get().cells[key]?.status === 'error') { patchCell(key, { status: 'idle', error: null }); get().loadCell(laneId, columnId); } else get().loadMore(laneId, columnId);
    },

    /** After a conflict: drop local card state and refetch board counts; visible cells reload themselves. */
    resync: async () => {
      const { boardId } = get();
      set({ cells: {}, cards: {}, grabbed: null });
      try {
        const res = await kanbanApi.getBoard(boardId);
        if (get().boardId === boardId) set({ board: res.data, counts: res.counts || {} });
      } catch { /* the next user action will surface the error */ }
    },

    toggleLane: (laneId) => set((s) => ({ collapsed: { ...s.collapsed, [laneId]: !s.collapsed[laneId] } })),
    setFocused: (id) => set({ focusedId: id }),
    requestFocus: (id) => set((s) => ({ focusRequest: { id, n: (s.focusRequest?.n || 0) + 1 } })),

    /* ------------------------ moving (optimistic) ------------------------ */
    moveLocal: (cardId, { laneId, columnId, index }) =>
      set((s) => {
        const card = s.cards[cardId];
        if (!card) return s;
        const fromKey = cellKey(card.lane, card.column);
        const toKey = cellKey(laneId, columnId);
        const from = s.cells[fromKey] || emptyCell();
        const to = fromKey === toKey ? from : (s.cells[toKey] || emptyCell());
        const base = to.ids.filter((id) => id !== cardId);
        const i = Math.max(0, Math.min(index, base.length));
        const toIds = [...base.slice(0, i), cardId, ...base.slice(i)];
        const cells = { ...s.cells, [fromKey]: { ...from, ids: fromKey === toKey ? toIds : from.ids.filter((id) => id !== cardId) } };
        if (fromKey !== toKey) cells[toKey] = { ...to, ids: toIds };
        return {
          cells,
          counts: adjustCounts(s.counts, { laneId: card.lane, columnId: card.column }, { laneId, columnId }),
          cards: { ...s.cards, [cardId]: { ...card, lane: laneId, column: columnId } },
        };
      }),

    /** Persist the card's current local position. `origin` lets us roll back if the server says no. */
    commitMove: (cardId, origin) => {
      const run = async () => {
        const s = get();
        const card = s.cards[cardId];
        if (!card) return { ok: false };
        const ids = (s.cells[cellKey(card.lane, card.column)] || emptyCell()).ids;
        const idx = ids.indexOf(cardId);
        if (origin && origin.laneId === card.lane && origin.columnId === card.column && origin.index === idx) return { ok: true, unchanged: true };
        const afterCardId = idx > 0 ? ids[idx - 1] : null;
        try {
          const res = await kanbanApi.moveCard(cardId, { lane: card.lane, column: card.column, afterCardId, version: card.version });
          if (get().boardId !== s.boardId) return { ok: true };
          set((st) => ({ cards: { ...st.cards, [cardId]: res.data }, counts: res.counts ?? st.counts }));
          const where = describe(cardId);
          if (res.warnings && res.warnings.length) {
            const w = res.warnings[0];
            const m = `${w.columnName} is over its WIP limit: ${w.count} cards, limit ${w.limit}.`;
            toast({ kind: 'warning', title: 'WIP limit exceeded', message: m });
            say(`Saved. ${card.title} is in ${where.text}. Warning: ${m}`);
          } else {
            say(`Saved. ${card.title} is in ${where.text}.`);
          }
          return { ok: true };
        } catch (e) {
          if (get().boardId !== s.boardId) return { ok: false };
          if (origin) get().moveLocal(cardId, origin); // rollback
          toast({ kind: 'error', title: e.code === 'WIP_LIMIT_REACHED' ? 'WIP limit reached' : 'Move not saved', message: errMsg(e) });
          say(`Move failed and was undone. ${errMsg(e)}`);
          if (e.code === 'STALE_CARD') get().resync();
          return { ok: false, error: e };
        }
      };
      const prev = moveQueue.get(cardId) || Promise.resolve();
      const p = prev.then(run);
      moveQueue.set(cardId, p.catch(() => {}));
      return p;
    },

    /** "Move to..." from the card dialog: top of the chosen swimlane/column. */
    moveTo: (cardId, laneId, columnId) => {
      const origin = placeOf(get(), cardId);
      get().moveLocal(cardId, { laneId, columnId, index: 0 });
      return get().commitMove(cardId, origin);
    },

    /* --------------------------- pointer drag --------------------------- */
    startDrag: (cardId) => set((s) => ({ dragging: cardId, dragOrigin: placeOf(s, cardId) })),
    endDrag: () => set({ dragging: null, dragOrigin: null }),
    dropAt: (cardId, target) => {
      const origin = get().dragOrigin || placeOf(get(), cardId);
      get().moveLocal(cardId, target);
      get().endDrag();
      return get().commitMove(cardId, origin);
    },

    /* -------------------------- keyboard "grab" -------------------------- */
    grab: (cardId) => {
      const s = get();
      if (s.grabbed || !s.cards[cardId]) return;
      set({ grabbed: { cardId, origin: placeOf(s, cardId) } });
      say(`Grabbed ${s.cards[cardId].title}, ${describe(cardId).text}. Arrow left and right change column, up and down reorder, shift with up or down changes swimlane. Space to drop, Escape to cancel.`);
    },

    kbMove: (dir) => {
      const s = get();
      if (!s.grabbed) return;
      const { cardId } = s.grabbed;
      const card = s.cards[cardId];
      const colIdx = s.board.columns.findIndex((c) => c._id === card.column);
      const laneIdx = s.board.lanes.findIndex((l) => l._id === card.lane);
      const ids = (s.cells[cellKey(card.lane, card.column)] || emptyCell()).ids;
      const i = ids.indexOf(cardId);
      const lenOf = (laneId, columnId) => (s.cells[cellKey(laneId, columnId)] || emptyCell()).ids.filter((id) => id !== cardId).length;
      let target = null;
      if (dir === 'left' || dir === 'right') {
        const col = s.board.columns[colIdx + (dir === 'right' ? 1 : -1)];
        if (col) target = { laneId: card.lane, columnId: col._id, index: Math.min(i, lenOf(card.lane, col._id)) };
      } else if (dir === 'up' || dir === 'down') {
        const j = i + (dir === 'down' ? 1 : -1);
        if (j >= 0 && j < ids.length) target = { laneId: card.lane, columnId: card.column, index: j };
      } else if (dir === 'laneUp' || dir === 'laneDown') {
        const lane = s.board.lanes[laneIdx + (dir === 'laneDown' ? 1 : -1)];
        if (lane) target = { laneId: lane._id, columnId: card.column, index: Math.min(i, lenOf(lane._id, card.column)) };
      }
      if (!target) { say(`Cannot move ${dir.replace('lane', 'swimlane ').toLowerCase()} any further.`); return; }
      if (target.laneId !== card.lane && s.collapsed[target.laneId]) set((st) => ({ collapsed: { ...st.collapsed, [target.laneId]: false } }));
      get().moveLocal(cardId, target);
      get().requestFocus(cardId);
      say(`${describe(cardId).text}.${wipNote(target.columnId)}`);
    },

    drop: () => {
      const { grabbed } = get();
      if (!grabbed) return;
      set({ grabbed: null });
      get().requestFocus(grabbed.cardId);
      return get().commitMove(grabbed.cardId, grabbed.origin);
    },

    cancelGrab: ({ refocus = true } = {}) => {
      const { grabbed } = get();
      if (!grabbed) return;
      get().moveLocal(grabbed.cardId, grabbed.origin);
      set({ grabbed: null });
      if (refocus) get().requestFocus(grabbed.cardId);
      say('Move cancelled. The card is back where it was.');
    },

    /* ----------------------------- mutations ----------------------------- */
    createCard: async (values) => {
      const { boardId } = get();
      const res = await kanbanApi.createCard(boardId, values); // errors bubble to the form
      set((s) => {
        const key = cellKey(res.data.lane, res.data.column);
        const cell = s.cells[key];
        const cells = { ...s.cells };
        // The new card ranks last; only show it now if the whole list is loaded, otherwise scrolling will reach it.
        if (cell && cell.status === 'ready' && !cell.hasMore) cells[key] = { ...cell, ids: [...cell.ids, res.data._id] };
        return { cards: { ...s.cards, [res.data._id]: res.data }, cells, counts: res.counts ?? s.counts };
      });
      if (res.warnings && res.warnings.length) toast({ kind: 'warning', title: 'WIP limit exceeded', message: `${res.warnings[0].columnName} now has ${res.warnings[0].count} cards (limit ${res.warnings[0].limit}).` });
      else toast({ kind: 'success', message: `Added "${res.data.title}".` });
      return res.data;
    },

    updateCard: async (cardId, values) => {
      const card = get().cards[cardId];
      const res = await kanbanApi.updateCard(cardId, { ...values, version: card.version });
      set((s) => ({ cards: { ...s.cards, [cardId]: { ...s.cards[cardId], ...res.data } } }));
      toast({ kind: 'success', message: 'Saved.' });
      return res.data;
    },

    deleteCard: async (cardId) => {
      const card = get().cards[cardId];
      const res = await kanbanApi.deleteCard(cardId);
      set((s) => {
        const key = cellKey(card.lane, card.column);
        const cards = { ...s.cards };
        delete cards[cardId];
        const cell = s.cells[key];
        return { cards, cells: cell ? { ...s.cells, [key]: { ...cell, ids: cell.ids.filter((id) => id !== cardId) } } : s.cells, counts: res.counts ?? s.counts };
      });
      toast({ kind: 'success', message: `Deleted "${card.title}".` });
    },

    updateColumn: async (columnId, values) => {
      const res = await kanbanApi.updateColumn(get().boardId, columnId, values);
      set({ board: res.data, counts: res.counts ?? get().counts });
      toast({ kind: 'success', message: 'WIP limit updated.' });
    },

    updateSettings: async (values) => {
      try {
        const res = await kanbanApi.updateSettings(get().boardId, values);
        set({ board: res.data, counts: res.counts ?? get().counts });
        toast({ kind: 'success', message: values.wipMode === 'hard' ? 'WIP limits now block moves into full columns.' : 'WIP limits now warn only.' });
      } catch (e) { toast({ kind: 'error', title: 'Could not change WIP mode', message: errMsg(e) }); }
    },
  };
});
