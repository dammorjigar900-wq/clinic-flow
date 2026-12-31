import { useRealtimeStore } from '../realtime/realtimeStore';
import { fmtDateTime } from '../features/agency/format';

/** Admin announcements, delivered live (and recovered after a reconnect). Critical ones are announced assertively. */
export function BroadcastBanner() {
  const broadcasts = useRealtimeStore((s) => s.broadcasts);
  const dismiss = useRealtimeStore((s) => s.dismissBroadcast);
  if (!broadcasts.length) return null;
  return (
    <section aria-label="Announcements" className="announcements">
      {broadcasts.slice(0, 3).map((b) => (
        <div key={b.seq} role={b.severity === 'critical' ? 'alert' : 'status'} className={`announce announce--${b.severity}`}>
          <div>
            <strong>{b.title}</strong> <span>{b.body}</span>
            <small> · {b.createdByName}, {fmtDateTime(b.createdAt)}</small>
          </div>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => dismiss(b.seq)} aria-label={`Dismiss announcement: ${b.title}`}>Dismiss</button>
        </div>
      ))}
    </section>
  );
}
