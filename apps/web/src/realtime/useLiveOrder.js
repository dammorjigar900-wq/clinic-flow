import { useEffect, useState } from 'react';
import { realtime } from './client';

/**
 * Live view of one order. `snapshot` is the REST copy (it carries `seq`); the hook joins the order's room starting
 * from that seq, so nothing between "fetched" and "joined" is lost. A new snapshot (after a reload) starts a fresh watch.
 */
export function useLiveOrder(snapshot, onNeedsReload) {
  const [watch, setWatch] = useState(null);
  const [, bump] = useState(0);

  useEffect(() => {
    const w = realtime.watch(snapshot);
    w.onNeedsReload = onNeedsReload;
    const off = w.subscribe(() => bump((n) => n + 1));
    setWatch(w);
    return () => { off(); realtime.unwatch(snapshot._id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot]);

  return watch && watch.sync.order._id === snapshot._id
    ? watch.view()
    : { order: snapshot, applied: [], presence: 0, revoked: null, error: null, needsReload: false };
}
