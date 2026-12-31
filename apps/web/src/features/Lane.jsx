import { useContext } from 'react';
import { useBoardStore } from '../store/boardStore';
import { BoardUiContext } from './BoardUiContext';
import { Cell } from './Cell';

export function Lane({ lane, columns }) {
  const ui = useContext(BoardUiContext);
  const collapsed = useBoardStore((s) => Boolean(s.collapsed[lane._id]));
  const total = useBoardStore((s) => Object.values(s.counts).reduce((n, c) => n + (c.lanes[lane._id] || 0), 0));
  const toggle = useBoardStore((s) => s.toggleLane);
  const bodyId = `lane-body-${lane._id}`;

  return (
    <section className="lane" aria-label={`${lane.name} swimlane`}>
      <div className="lane-header">
        <h3>
          <button type="button" className="lane-toggle" aria-expanded={!collapsed} aria-controls={bodyId} onClick={() => toggle(lane._id)}>
            <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
            <span className="dot" style={{ background: lane.color || '#6b7280' }} aria-hidden="true" />
            {lane.name}
            <span className="lane-count">{total} {total === 1 ? 'case' : 'cases'}</span>
          </button>
        </h3>
        <button type="button" className="btn btn--small" onClick={() => ui.onAddCard(lane._id)} aria-label={`Add case to ${lane.name}`}>+ Add case</button>
      </div>
      <div id={bodyId} className="row" hidden={collapsed}>
        {!collapsed && columns.map((c) => <Cell key={c._id} lane={lane} column={c} />)}
      </div>
    </section>
  );
}
