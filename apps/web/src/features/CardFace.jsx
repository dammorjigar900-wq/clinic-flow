const PRIORITY_LABEL = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };

/** Presentation only: shared by the in-list card and the drag overlay. Priority is text + colour, never colour alone. */
export function CardFace({ card }) {
  return (
    <>
      <span className="card-title">{card.title}</span>
      <span className="card-meta">
        <span className="chip chip--code">{card.patientCode}</span>
        <span className={`chip chip--${card.priority}`}>{PRIORITY_LABEL[card.priority] || card.priority}</span>
      </span>
      <span className="card-foot">
        <span>{card.assignee || 'Unassigned'}</span>
        <span>{card.branch}</span>
      </span>
    </>
  );
}
