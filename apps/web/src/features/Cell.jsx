import { useRef } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { useBoardStore } from '../store/boardStore';
import { InfiniteList } from '../components/InfiniteList';
import { useSentinel } from '../hooks/useSentinel';
import { Card } from './Card';
import { cellKey, cellCount, wouldExceed } from '../lib/boardMath';

const EMPTY = { ids: [], hasMore: true, status: 'idle', loadingMore: false, error: null, moreError: null };

/**
 * One swimlane x column cell = ONE independent cursor-paginated list.
 * It fetches its first page only when scrolled into view and further pages as you scroll inside it.
 */
export function Cell({ lane, column }) {
  const key = cellKey(lane._id, column._id);
  const cell = useBoardStore((s) => s.cells[key]) || EMPTY;
  const count = useBoardStore((s) => cellCount(s.counts, column._id, lane._id));
  const board = useBoardStore((s) => s.board);
  const counts = useBoardStore((s) => s.counts);
  const dragCard = useBoardStore((s) => (s.dragging ? s.cards[s.dragging] : null));
  const { loadCell, loadMore, retryCell } = useBoardStore.getState();
  const { setNodeRef, isOver } = useDroppable({ id: `cell:${key}`, data: { laneId: lane._id, columnId: column._id } });
  const scrollRef = useRef(null);
  const probeRef = useSentinel(() => loadCell(lane._id, column._id), { enabled: cell.status === 'idle', fallback: 'immediate' });
  const warn = Boolean(isOver && dragCard && wouldExceed(board, counts, dragCard, column._id));

  return (
    <div
      ref={setNodeRef}
      data-cell={key}
      role="group"
      aria-label={`${lane.name}, ${column.name}: ${count} ${count === 1 ? 'case' : 'cases'}`}
      className={`cell ${isOver ? 'cell--over' : ''} ${warn ? 'cell--warn' : ''}`}
    >
      <div ref={probeRef} data-lazy-probe className="probe" aria-hidden="true" />
      <span className="cell-count" aria-hidden="true">{count}</span>
      <div ref={scrollRef} className="cell-scroll">
        <InfiniteList
          items={cell.ids}
          renderItem={(id) => <Card key={id} cardId={id} />}
          loading={cell.status === 'idle' || cell.status === 'loading'}
          loadingMore={cell.loadingMore}
          error={cell.status === 'error' ? cell.error : null}
          moreError={cell.moreError}
          hasMore={cell.hasMore}
          onLoadMore={() => loadMore(lane._id, column._id)}
          onRetry={() => retryCell(lane._id, column._id)}
          empty={<p className="cell-empty">No cases</p>}
          label={`${lane.name}, ${column.name} cases`}
          listClassName="cards"
          rootRef={scrollRef}
          skeletons={2}
        />
      </div>
      {warn && <p className="cell-warn" aria-hidden="true">⚠ Over WIP limit</p>}
    </div>
  );
}
