import { useEffect, useState } from 'react';
import { subscribe } from '../pwa/offlineQueue';
import { useUiStore } from '../store/uiStore';

/** Shows `patch` immediately. Errors drop it (rollback). Success keeps it until a newer live event has arrived. */
export function useOptimistic(confirmed) {
  const [pending, setPending] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setPending((p) => p.filter((x) => !(x.done && confirmed.seq > x.seq))); }, [confirmed.seq, busy]);
  useEffect(() => subscribe((e) => { if (e.type === 'rejected') setPending([]); }), []);

  const run = async (patch, action) => {
    const entry = { patch, seq: confirmed.seq, done: false };
    setPending((p) => [...p, entry]);
    setBusy(true);
    try {
      await action();
      entry.done = true;
    } catch (e) {
      setPending((p) => p.filter((x) => x !== entry));
      useUiStore.getState().toast({ kind: 'error', title: 'Change undone', message: e.message });
    } finally { setBusy(false); }
  };

  return { view: pending.reduce((o, x) => x.patch(o), confirmed), busy, run };
}
