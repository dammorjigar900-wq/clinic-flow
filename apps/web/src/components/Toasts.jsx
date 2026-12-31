import { useEffect } from 'react';
import { useUiStore } from '../store/uiStore';

function Toast({ toast, onDismiss }) {
  useEffect(() => {
    const h = setTimeout(() => onDismiss(toast.id), toast.kind === 'success' ? 3500 : 9000);
    return () => clearTimeout(h);
  }, [toast.id, toast.kind, onDismiss]);
  return (
    <div role={toast.kind === 'error' ? 'alert' : 'status'} className={`toast toast--${toast.kind}`}>
      <span aria-hidden="true" className="toast-icon">{{ error: '✕', warning: '⚠', success: '✓' }[toast.kind] || 'ℹ'}</span>
      <p>{toast.title && <strong>{toast.title}. </strong>}{toast.message}</p>
      <button type="button" className="btn btn--ghost btn--small" aria-label="Dismiss notification" onClick={() => onDismiss(toast.id)}>✕</button>
    </div>
  );
}

export function Toasts() {
  const toasts = useUiStore((s) => s.toasts);
  const dismiss = useUiStore((s) => s.dismissToast);
  return <div className="toasts" role="region" aria-label="Notifications">{toasts.map((t) => <Toast key={t.id} toast={t} onDismiss={dismiss} />)}</div>;
}

/** Polite live region: keyboard moves and saves are announced to screen readers. */
export function LiveRegion() {
  const announcement = useUiStore((s) => s.announcement);
  return <div className="sr-only" aria-live="polite" aria-atomic="true" data-testid="live-region">{announcement}</div>;
}
