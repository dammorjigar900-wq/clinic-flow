import { request } from '../api/client';
import { useAuthStore } from '../store/authStore';

const KEY = 'clinic-flow-queue';
const listeners = new Set();
let flushing = false;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const write = (q) => { localStorage.setItem(KEY, JSON.stringify(q)); emit({ type: 'change' }); };
const emit = (e) => listeners.forEach((fn) => fn(e));
const uid = () => useAuthStore.getState().user?.email;
const retryable = (e) => e.status === 0 || e.status === 401 || e.status === 429 || e.status >= 500 || e.code === 'IDEMPOTENCY_IN_PROGRESS';
const post = (item) => request(item.path, { method: 'POST', body: item.body, headers: { 'Idempotency-Key': item.key } });

export const pendingCount = () => read().filter((i) => i.user === uid()).length;
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Send now; if the server cannot be reached, keep it. The same key is reused, so a retry never repeats the action. */
export async function sendOrQueue(path, body) {
  const item = { path, body, user: uid(), key: crypto.randomUUID() };
  if (navigator.onLine !== false) {
    try { return await post(item); } catch (e) { if (e.status !== 0) throw e; }
  }
  write([...read(), item]);
  return { queued: true };
}

export async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    for (const item of read().filter((i) => i.user === uid())) {
      try { await post(item); } catch (e) {
        if (retryable(e)) break; // keep order, try again later
        emit({ type: 'rejected', message: e.message });
      }
      write(read().filter((i) => i.key !== item.key));
    }
  } finally { flushing = false; }
}
