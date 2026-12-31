import { memo, useContext } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { useBoardStore } from '../store/boardStore';
import { BoardUiContext } from './BoardUiContext';
import { CardFace } from './CardFace';

/**
 * Pointer: drag with mouse, or long-press on touch (dnd-kit).
 * Keyboard (roving tabindex): arrows move focus, Space grabs/drops, Enter opens, Esc cancels.
 */
export const Card = memo(function Card({ cardId }) {
  const ui = useContext(BoardUiContext);
  const card = useBoardStore((s) => s.cards[cardId]);
  const grabbed = useBoardStore((s) => s.grabbed?.cardId === cardId);
  const dragging = useBoardStore((s) => s.dragging === cardId);
  const { setNodeRef, listeners } = useDraggable({ id: cardId });
  if (!card) return null;

  const label = `${card.title}. Patient ${card.patientCode}. ${card.priority} priority. ${card.assignee ? `Assigned to ${card.assignee}` : 'Unassigned'}. ${card.branch} branch.`;
  return (
    <li className="card-item">
      <div
        ref={setNodeRef}
        {...listeners}
        role="button"
        tabIndex={ui.tabStopId === cardId ? 0 : -1}
        aria-pressed={grabbed}
        aria-roledescription="draggable card"
        aria-describedby="kb-help"
        aria-label={label}
        data-card-id={cardId}
        data-lane={card.lane}
        data-column={card.column}
        className={`card card--${card.priority} ${grabbed ? 'is-grabbed' : ''} ${dragging ? 'is-dragging' : ''}`}
        onKeyDown={(e) => ui.onCardKeyDown(e, cardId)}
        onClick={() => ui.onOpenCard(cardId)}
        onFocus={() => useBoardStore.getState().setFocused(cardId)}
      >
        <CardFace card={card} />
      </div>
    </li>
  );
});
