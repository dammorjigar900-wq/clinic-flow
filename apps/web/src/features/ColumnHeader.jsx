import { useContext } from 'react';
import { useBoardStore } from '../store/boardStore';
import { useCanManage } from '../store/authStore';
import { BoardUiContext } from './BoardUiContext';
import { columnTotal, wipStatus } from '../lib/boardMath';

const ICON = { over: '⚠', at: '●', near: '▲' };

export function ColumnHeader({ column }) {
  const ui = useContext(BoardUiContext);
  const canManage = useCanManage();
  const count = useBoardStore((s) => columnTotal(s.counts, column._id));
  const st = wipStatus(column.wipLimit, count);
  const text = column.wipLimit > 0 ? `${count}/${column.wipLimit}` : `${count}`;
  const aria = column.wipLimit > 0
    ? `${column.name}: ${count} of ${column.wipLimit} cases. ${st.label}.`
    : `${column.name}: ${count} cases. No WIP limit.`;

  return (
    <div className={`colhead colhead--${st.level}`}>
      <div className="colhead-top">
        <h3 className="colhead-name">{column.name}</h3>
        {canManage && (
          <button type="button" className="btn btn--ghost btn--small" onClick={() => ui.onEditWip(column._id)} aria-label={`Edit WIP limit for ${column.name}`}>⚙</button>
        )}
      </div>
      <p className={`wip wip--${st.level}`} aria-label={aria}>
        <span aria-hidden="true" className="wip-num">{text}</span>
        {ICON[st.level] && <span aria-hidden="true" className="wip-text">{ICON[st.level]} {st.label}</span>}
        {st.level === 'none' && <span aria-hidden="true" className="wip-text">No limit</span>}
      </p>
    </div>
  );
}
