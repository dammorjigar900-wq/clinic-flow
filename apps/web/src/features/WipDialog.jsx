import { Modal } from '../components/Modal';
import { TextField, FormErrors } from '../components/Fields';
import { useForm } from '../hooks/useForm';
import { useBoardStore } from '../store/boardStore';
import { columnTotal } from '../lib/boardMath';
import { schemas } from '../lib/shared';

export function WipDialog({ column, onClose }) {
  const count = useBoardStore((s) => columnTotal(s.counts, column._id));
  const form = useForm({
    initial: { wipLimit: String(column.wipLimit) },
    schema: schemas.columnUpdateSchema,
    onSubmit: async (data) => { await useBoardStore.getState().updateColumn(column._id, data); onClose(); },
  });
  return (
    <Modal title={`WIP limit: ${column.name}`} onClose={onClose}>
      <form {...form.formProps} aria-label="Edit WIP limit">
        <FormErrors errors={form.errors} formError={form.formError} />
        <p className="muted">This column currently holds {count} {count === 1 ? 'case' : 'cases'} across all swimlanes.</p>
        <TextField label="WIP limit" name="wipLimit" type="number" inputMode="numeric" min="0" value={form.values.wipLimit} onChange={form.setField}
          error={form.errors.wipLimit} hint="Maximum cases allowed in this column across all swimlanes. 0 means no limit." data-autofocus />
        <div className="actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={form.submitting}>{form.submitting ? 'Saving…' : 'Save limit'}</button>
        </div>
      </form>
    </Modal>
  );
}
