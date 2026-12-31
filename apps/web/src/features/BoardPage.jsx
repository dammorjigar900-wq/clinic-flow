import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useSensor, useSensors, pointerWithin, rectIntersection } from '@dnd-kit/core';
import { useBoardStore } from '../store/boardStore';
import { useCanManage } from '../store/authStore';
import { Skeleton, ErrorState, EmptyState } from '../components/States';
import { BoardUiContext } from './BoardUiContext';
import { ColumnHeader } from './ColumnHeader';
import { Lane } from './Lane';
import { CardFace } from './CardFace';
import { CardDialog } from './CardDialog';
import { WipDialog } from './WipDialog';
import { ActivityPanel } from './ActivityPanel';
import { cellKey, columnTotal, dropIndexFromRects, wipStatus } from '../lib/boardMath';
import { findFocusTarget, KEY_TO_DIR } from '../lib/kbNav';

const collision = (args) => { const p = pointerWithin(args); return p.length ? p : rectIntersection(args); };

export default function BoardPage() {
  const { boardId } = useParams();
  const board = useBoardStore((s) => s.board);
  const status = useBoardStore((s) => s.boardStatus);
  const error = useBoardStore((s) => s.boardError);
  const counts = useBoardStore((s) => s.counts);
  const cells = useBoardStore((s) => s.cells);
  const cards = useBoardStore((s) => s.cards);
  const focusedId = useBoardStore((s) => s.focusedId);
  const focusRequest = useBoardStore((s) => s.focusRequest);
  const dragCard = useBoardStore((s) => (s.dragging ? s.cards[s.dragging] : null));
  const canManage = useCanManage();
  const rootRef = useRef(null);
  const suppressClickUntil = useRef(0);
  const [dialog, setDialog] = useState(null);

  useEffect(() => { useBoardStore.getState().loadBoard(boardId); return () => useBoardStore.getState().reset(); }, [boardId]);

  useEffect(() => {
    if (!focusRequest) return;
    rootRef.current?.querySelector(`[data-card-id="${focusRequest.id}"]`)?.focus();
  }, [focusRequest]);

  const columnOrder = useMemo(() => (board ? board.columns.map((c) => c._id) : []), [board]);
  const firstId = useMemo(() => {
    if (!board) return null;
    for (const l of board.lanes) for (const c of board.columns) { const ids = cells[cellKey(l._id, c._id)]?.ids; if (ids && ids.length) return ids[0]; }
    return null;
  }, [board, cells]);
  const tabStopId = focusedId && cards[focusedId] ? focusedId : firstId; // roving tabindex: ONE tab stop for the whole board

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );

  const onOpenCard = useCallback((cardId) => {
    if (Date.now() < suppressClickUntil.current) return; // a drag just ended; ignore the trailing click
    setDialog({ type: 'card', mode: 'edit', cardId });
  }, []);

  const onCardKeyDown = useCallback((e, cardId) => {
    const st = useBoardStore.getState();
    const dir = KEY_TO_DIR[e.key];
    if (st.grabbed && st.grabbed.cardId === cardId) {
      if (dir) {
        e.preventDefault();
        st.kbMove(e.shiftKey && (dir === 'up' || dir === 'down') ? (dir === 'up' ? 'laneUp' : 'laneDown') : dir);
      } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); st.drop(); }
      else if (e.key === 'Escape') { e.preventDefault(); st.cancelGrab(); }
      else if (e.key === 'Tab') st.cancelGrab({ refocus: false });
      return;
    }
    if (e.key === ' ') { e.preventDefault(); st.grab(cardId); }
    else if (e.key === 'Enter') { e.preventDefault(); onOpenCard(cardId); }
    else if (dir) { e.preventDefault(); findFocusTarget(rootRef.current, e.currentTarget, dir, columnOrder)?.focus(); }
  }, [columnOrder, onOpenCard]);

  const ui = useMemo(() => ({
    tabStopId, onCardKeyDown, onOpenCard,
    onAddCard: (laneId) => setDialog({ type: 'card', mode: 'create', defaults: { lane: laneId } }),
    onEditWip: (columnId) => setDialog({ type: 'wip', columnId }),
  }), [tabStopId, onCardKeyDown, onOpenCard]);

  function onDragEnd(e) {
    const st = useBoardStore.getState();
    const id = String(e.active.id);
    suppressClickUntil.current = Date.now() + 250;
    const over = e.over && e.over.data.current;
    if (!over) { st.endDrag(); return; }
    const cellEl = rootRef.current?.querySelector(`[data-cell="${cellKey(over.laneId, over.columnId)}"]`);
    const rects = cellEl ? [...cellEl.querySelectorAll('[data-card-id]')].filter((el) => el.dataset.cardId !== id).map((el) => el.getBoundingClientRect()) : [];
    const t = e.active.rect.current.translated;
    st.dropAt(id, { laneId: over.laneId, columnId: over.columnId, index: dropIndexFromRects(t ? t.top + t.height / 2 : Infinity, rects) });
  }
  const onDragCancel = () => { suppressClickUntil.current = Date.now() + 250; useBoardStore.getState().endDrag(); };

  if (status === 'loading' || status === 'idle') return <div className="page"><Skeleton count={5} label="Loading board" /></div>;
  if (status === 'error') return <div className="page"><ErrorState message={error} onRetry={() => useBoardStore.getState().loadBoard(boardId)} /><p><Link to="/boards">Back to boards</Link></p></div>;

  const overCols = board.columns.filter((c) => wipStatus(c.wipLimit, columnTotal(counts, c._id)).level === 'over');
  const totalCards = Object.values(counts).reduce((n, c) => n + c.total, 0);
  const dialogColumn = dialog?.type === 'wip' ? board.columns.find((c) => c._id === dialog.columnId) : null;
  const announcements = {
    onDragStart: ({ active }) => `Picked up ${cards[active.id]?.title || 'card'}.`,
    onDragOver: ({ over }) => (over ? 'Over a list.' : 'Not over a list.'),
    onDragEnd: () => undefined,
    onDragCancel: () => 'Drag cancelled.',
  };

  return (
    <div className="page page--board">
      <div className="board-head">
        <div>
          <p className="crumb"><Link to="/boards">Boards</Link> / </p>
          <h1>{board.name}</h1>
        </div>
        <div className="board-tools">
          {canManage && (
            <label className="inline-label">WIP limits
              <select value={board.wipMode} onChange={(e) => useBoardStore.getState().updateSettings({ wipMode: e.target.value })} aria-label="WIP limit enforcement">
                <option value="soft">Warn only</option>
                <option value="hard">Block moves into full columns</option>
              </select>
            </label>
          )}
          <button type="button" className="btn" onClick={() => setDialog({ type: 'activity' })}>Activity</button>
          <button type="button" className="btn btn--primary" onClick={() => setDialog({ type: 'card', mode: 'create', defaults: {} })}>+ New case</button>
        </div>
      </div>

      <p id="kb-help" className="sr-only">
        Keyboard: arrow keys move between cases. Space picks up a case; then left and right arrows change column, up and down reorder, shift with up or down changes swimlane; Space drops, Escape cancels. Enter opens the case.
      </p>

      {overCols.length > 0 && (
        <div role="status" className="banner banner--warn">
          <strong>⚠ WIP limit exceeded:</strong>{' '}
          {overCols.map((c) => `${c.name} (+${columnTotal(counts, c._id) - c.wipLimit})`).join(', ')}.{' '}
          {board.wipMode === 'hard' ? 'Moves into full columns are blocked.' : 'Finish or move cases before starting new ones.'}
        </div>
      )}
      {totalCards === 0 && (
        <EmptyState title="No cases on this board yet">Add the first case to start tracking patient flow.</EmptyState>
      )}

      <BoardUiContext.Provider value={ui}>
        <DndContext sensors={sensors} collisionDetection={collision} onDragStart={(e) => useBoardStore.getState().startDrag(String(e.active.id))}
          onDragEnd={onDragEnd} onDragCancel={onDragCancel} accessibility={{ announcements, screenReaderInstructions: { draggable: 'Use the keyboard controls described on the board.' } }}>
          <div className="board-scroller" ref={rootRef} data-board data-columns={columnOrder.join(',')}>
            <div className="board" style={{ '--cols': board.columns.length }}>
              <div className="row col-headers">
                {board.columns.map((c) => <ColumnHeader key={c._id} column={c} />)}
              </div>
              {board.lanes.map((l) => <Lane key={l._id} lane={l} columns={board.columns} />)}
            </div>
          </div>
          <DragOverlay>{dragCard ? <div className="card card--overlay"><CardFace card={dragCard} /></div> : null}</DragOverlay>
        </DndContext>
      </BoardUiContext.Provider>

      {dialog?.type === 'card' && <CardDialog mode={dialog.mode} cardId={dialog.cardId} defaults={dialog.defaults} onClose={() => setDialog(null)} />}
      {dialogColumn && <WipDialog column={dialogColumn} onClose={() => setDialog(null)} />}
      {dialog?.type === 'activity' && <ActivityPanel boardId={board._id} onClose={() => setDialog(null)} />}
    </div>
  );
}
