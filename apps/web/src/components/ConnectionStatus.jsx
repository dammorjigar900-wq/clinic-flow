import { useRealtimeStore } from '../realtime/realtimeStore';

const LABEL = { live: 'Live', connecting: 'Connecting…', reconnecting: 'Reconnecting… changes will catch up', offline: 'Offline' };

/** Always visible, so nobody wonders whether the screen is current. Text + dot (never colour alone). */
export function ConnectionStatus() {
  const status = useRealtimeStore((s) => s.status);
  return (
    <span role="status" className={`conn conn--${status}`}>
      <span className="conn-dot" aria-hidden="true" />
      {LABEL[status]}
    </span>
  );
}
