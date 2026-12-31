import { Modal } from '../components/Modal';
import { InfiniteList } from '../components/InfiniteList';
import { EmptyState } from '../components/States';
import { useInfiniteList } from '../hooks/useInfiniteList';
import { kanbanApi } from '../api/kanban';

const fmt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const place = (p) => (p ? [p.lane, p.column].filter(Boolean).join(' / ') : '');

function describe(a) {
  switch (a.type) {
    case 'created': return `added "${a.cardTitle}" to ${place(a.to)}`;
    case 'moved': return `moved "${a.cardTitle}" from ${place(a.from)} to ${place(a.to)}`;
    case 'deleted': return `deleted "${a.cardTitle}"`;
    default: return `${a.note || 'edited'} on "${a.cardTitle}"`;
  }
}

/** Board audit trail: newest first, cursor-paginated, infinite scroll. */
export function ActivityPanel({ boardId, onClose }) {
  const list = useInfiniteList((cursor) => kanbanApi.listActivity(boardId, { cursor, limit: 12 }), [boardId]);
  return (
    <Modal title="Board activity" onClose={onClose} className="modal--drawer">
      <InfiniteList
        {...list}
        onLoadMore={list.loadMore}
        onRetry={list.retry}
        label="Board activity"
        listClassName="activity"
        empty={<EmptyState title="No activity yet">Moves, edits and new cases will appear here.</EmptyState>}
        renderItem={(a) => (
          <li key={a._id}>
            <p><strong>{a.byName}</strong> {describe(a)}</p>
            <time dateTime={a.createdAt}>{fmt.format(new Date(a.createdAt))}</time>
          </li>
        )}
      />
    </Modal>
  );
}
