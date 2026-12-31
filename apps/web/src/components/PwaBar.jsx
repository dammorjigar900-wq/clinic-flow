import { useEffect, useState } from 'react';
import { flush, pendingCount, subscribe } from '../pwa/offlineQueue';
import { useUiStore } from '../store/uiStore';

let deferred = null; // the browser can fire this before React mounts
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; window.dispatchEvent(new Event('can-install')); });

export function PwaBar() {
  const [canInstall, setCanInstall] = useState(Boolean(deferred));
  const [count, setCount] = useState(pendingCount);

  useEffect(() => {
    const show = () => setCanInstall(true);
    const off = subscribe((e) => {
      setCount(pendingCount());
      if (e.type === 'rejected') useUiStore.getState().toast({ kind: 'error', title: 'A saved change was rejected', message: e.message });
    });
    window.addEventListener('can-install', show);
    window.addEventListener('online', flush);
    const timer = setInterval(flush, 15000);
    flush();
    return () => { off(); clearInterval(timer); window.removeEventListener('can-install', show); window.removeEventListener('online', flush); };
  }, []);

  const install = async () => { await deferred.prompt(); deferred = null; setCanInstall(false); };

  return (
    <>
      {count > 0 && <span role="status" className="muted">{count} waiting to send</span>}
      {canInstall && <button type="button" className="btn btn--small" onClick={install}>Install app</button>}
    </>
  );
}
