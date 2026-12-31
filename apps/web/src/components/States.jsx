export function Skeleton({ count = 3, label = 'Loading' }) {
  return (
    <div role="status" aria-busy="true" className="skeletons">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: count }, (_, i) => <div key={i} className="skeleton" />)}
    </div>
  );
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry, compact = false }) {
  return (
    <div role="alert" className={`error-state ${compact ? 'error-state--compact' : ''}`}>
      <p>{message || 'Something went wrong.'}</p>
      {onRetry && <button type="button" className="btn btn--small" onClick={onRetry}>Retry</button>}
    </div>
  );
}
