import { useState } from 'react';
import { Modal } from '../components/Modal';
import { TextField, TextAreaField, SelectField, FormErrors } from '../components/Fields';
import { useForm } from '../hooks/useForm';
import { useBoardStore } from '../store/boardStore';
import { useCanManage } from '../store/authStore';
import { schemas, PRIORITIES, CLINIC_BRANCHES } from '../lib/shared';

const priorityOptions = PRIORITIES.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }));
const branchOptions = CLINIC_BRANCHES.map((b) => ({ value: b, label: b }));

export function CardDialog({ mode, cardId, defaults = {}, onClose }) {
  const board = useBoardStore((s) => s.board);
  const card = useBoardStore((s) => (cardId ? s.cards[cardId] : null));
  const { createCard, updateCard, deleteCard, moveTo } = useBoardStore.getState();
  const canManage = useCanManage();
  const editing = mode === 'edit' && card;
  const laneOptions = board.lanes.map((l) => ({ value: l._id, label: l.name }));
  const columnOptions = board.columns.map((c) => ({ value: c._id, label: c.name }));

  const form = useForm({
    initial: editing
      ? { title: card.title, description: card.description || '', assignee: card.assignee || '', priority: card.priority, branch: card.branch }
      : { title: '', patientCode: '', description: '', assignee: '', priority: 'normal', branch: '', lane: defaults.lane || board.lanes[0]._id, column: defaults.column || board.columns[0]._id },
    schema: editing ? schemas.cardUpdateSchema : schemas.cardCreateSchema,
    onSubmit: async (data) => {
      if (editing) await updateCard(cardId, data); else await createCard(data);
      onClose();
    },
  });
  const f = (name) => ({ name, value: form.values[name], onChange: form.setField, error: form.errors[name] });

  // "Move to" (edit mode): a fully keyboard / screen-reader friendly alternative to dragging.
  const [target, setTarget] = useState(editing ? { lane: card.lane, column: card.column } : null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const samePlace = editing && target.lane === card.lane && target.column === card.column;

  return (
    <Modal title={editing ? `Case: ${card.title}` : 'New case'} onClose={onClose}>
      <form {...form.formProps} aria-label={editing ? 'Edit case' : 'New case'}>
        <FormErrors errors={form.errors} formError={form.formError} />
        <TextField label="Title" {...f('title')} data-autofocus maxLength={120} />
        {editing
          ? <p className="readonly"><span>Patient code</span> <strong>{card.patientCode}</strong></p>
          : <TextField label="Patient code" {...f('patientCode')} hint="Code only, e.g. PT-10234. Never enter patient names." />}
        <TextAreaField label="Description (optional)" {...f('description')} />
        <TextField label="Assignee (optional)" {...f('assignee')} />
        <div className="grid2">
          <SelectField label="Priority" {...f('priority')} options={priorityOptions} />
          <SelectField label="Branch" {...f('branch')} options={branchOptions} placeholder="Select a branch" />
        </div>
        {!editing && (
          <div className="grid2">
            <SelectField label="Swimlane" {...f('lane')} options={laneOptions} />
            <SelectField label="Column" {...f('column')} options={columnOptions} />
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={form.submitting}>{form.submitting ? 'Saving…' : editing ? 'Save changes' : 'Add case'}</button>
        </div>
      </form>

      {editing && (
        <>
          <fieldset className="move-box">
            <legend>Move to</legend>
            <div className="grid2">
              <SelectField label="Swimlane" name="moveLane" value={target.lane} onChange={(_, v) => setTarget((t) => ({ ...t, lane: v }))} options={laneOptions} />
              <SelectField label="Column" name="moveColumn" value={target.column} onChange={(_, v) => setTarget((t) => ({ ...t, column: v }))} options={columnOptions} />
            </div>
            <button type="button" className="btn" disabled={samePlace} onClick={() => { moveTo(cardId, target.lane, target.column); onClose(); }}>Move to top of that list</button>
          </fieldset>
          {canManage && (
            <div className="danger-zone">
              {!confirmDelete
                ? <button type="button" className="btn btn--danger-outline" onClick={() => setConfirmDelete(true)}>Delete case…</button>
                : (
                  <>
                    <p role="alert">Delete "{card.title}" permanently?</p>
                    <button type="button" className="btn btn--danger" onClick={async () => { await deleteCard(cardId); onClose(); }}>Yes, delete</button>
                    <button type="button" className="btn btn--ghost" onClick={() => setConfirmDelete(false)}>Keep it</button>
                  </>
                )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
