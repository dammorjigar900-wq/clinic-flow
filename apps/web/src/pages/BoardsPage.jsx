import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { InfiniteList } from '../components/InfiniteList';
import { EmptyState } from '../components/States';
import { Modal } from '../components/Modal';
import { TextField, FormErrors } from '../components/Fields';
import { useInfiniteList } from '../hooks/useInfiniteList';
import { useForm } from '../hooks/useForm';
import { useCanManage } from '../store/authStore';
import { kanbanApi } from '../api/kanban';
import { schemas } from '../lib/shared';
import { CLINIC_TEMPLATE } from '../lib/templates';

function NewBoardDialog({ onClose }) {
  const navigate = useNavigate();
  const form = useForm({
    initial: { name: '' },
    schema: schemas.boardCreateSchema,
    prepare: (v) => ({ name: v.name, ...CLINIC_TEMPLATE }), // same schema the API enforces
    onSubmit: async (data) => { const res = await kanbanApi.createBoard(data); onClose(); navigate(`/boards/${res.data._id}`); },
  });
  return (
    <Modal title="New board" onClose={onClose}>
      <form {...form.formProps} aria-label="New board">
        <FormErrors errors={form.errors} formError={form.formError} />
        <TextField label="Board name" name="name" value={form.values.name} onChange={form.setField} error={form.errors.name} data-autofocus />
        <p className="muted">Starts with the clinic template: {CLINIC_TEMPLATE.columns.length} columns and {CLINIC_TEMPLATE.lanes.length} specialty swimlanes.</p>
        <div className="actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={form.submitting}>{form.submitting ? 'Creating…' : 'Create board'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function BoardsPage() {
  const canManage = useCanManage();
  const [creating, setCreating] = useState(false);
  const list = useInfiniteList((cursor) => kanbanApi.listBoards({ cursor, limit: 8 }), []);
  return (
    <div className="page">
      <div className="board-head">
        <h1>Boards</h1>
        {canManage && <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>+ New board</button>}
      </div>
      <InfiniteList
        {...list}
        onLoadMore={list.loadMore}
        onRetry={list.retry}
        label="Boards"
        listClassName="board-list"
        skeletons={4}
        empty={<EmptyState title="No boards yet">{canManage ? 'Create the first board to get started.' : 'Ask a clinic manager to create a board.'}</EmptyState>}
        renderItem={(b) => (
          <li key={b._id}>
            <Link to={`/boards/${b._id}`} className="board-card">
              <strong>{b.name}</strong>
              <span>{b.columns.length} columns · {b.lanes.length} swimlanes · {b.cardCount} {b.cardCount === 1 ? 'case' : 'cases'}</span>
            </Link>
          </li>
        )}
      />
      {creating && <NewBoardDialog onClose={() => { setCreating(false); list.reload(); }} />}
    </div>
  );
}
