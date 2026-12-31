import { io } from 'socket.io-client';
import { OrderSync } from './orderSync';
import { useAuthStore } from '../store/authStore';
import { useUiStore } from '../store/uiStore';
import { useRealtimeStore } from './realtimeStore';

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '') || undefined; // undefined = same origin (dev proxy)
const GAP_WAIT_MS = 400;     // wait briefly for a missing event to arrive by itself before asking for it
const MAX_GAP_RETRIES = 3;   // then give up and ask the page to reload its snapshot

const seqKey = () => `clinic-flow-bseq-${useAuthStore.getState().user?._id}`;
const readSeq = () => { try { const v = localStorage.getItem(seqKey()); return v === null ? null : Number(v); } catch { return null; } };
const writeSeq = (n) => { try { localStorage.setItem(seqKey(), String(n)); } catch { /* storage unavailable: fall back to "first visit" next time */ } };

/** One watched order: the sequencing state plus everything needed to recover it after a reconnect. */
class Watch {
  constructor(client, snapshot) {
    this.client = client;
    this.orderId = snapshot._id;
    this.sync = new OrderSync(snapshot);
    this.listeners = new Set();
    this.presence = 0;
    this.revoked = null;     // 'removed' | 'declined' once the server has taken our access away
    this.needsReload = false;
    this.error = null;
    this.gapTimer = null;
    this.gapTries = 0;
    this.version = 0;
    this.appliedVersion = -1;
    this.appliedCopy = [];
    this.onNeedsReload = null;
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  notify() { this.version += 1; this.listeners.forEach((fn) => fn()); }
  view() {
    // OrderSync appends to its array in place; React needs a NEW identity per change or memos/effects keyed on it go stale.
    if (this.appliedVersion !== this.version) { this.appliedCopy = [...this.sync.applied]; this.appliedVersion = this.version; }
    return { order: this.sync.order, applied: this.appliedCopy, presence: this.presence, revoked: this.revoked, error: this.error, needsReload: this.needsReload };
  }

  /** (Re)join the order room telling the server how far we got: it replies with every event we missed. */
  join() {
    const { socket } = this.client;
    if (!socket || !socket.connected || this.revoked) return;
    socket.emit('order:join', { orderId: this.orderId, lastSeq: this.sync.lastSeq }, (res) => this.onReplay(res));
  }

  requestSync() {
    const { socket } = this.client;
    if (!socket || !socket.connected) return;
    socket.emit('order:sync', { orderId: this.orderId, lastSeq: this.sync.lastSeq }, (res) => this.onReplay(res));
  }

  onReplay(res) {
    if (!res || !res.ok) { this.error = (res && res.error && res.error.message) || 'Could not join live updates'; this.notify(); return; }
    this.error = null;
    if (res.snapshotRequired) { this.needsReload = true; this.notify(); if (this.onNeedsReload) this.onNeedsReload(); return; }
    const { gap } = this.sync.ingestMany(res.events);
    this.afterIngest(gap);
    this.notify();
  }

  handle(ev) {
    const { gap } = this.sync.ingest(ev);
    this.afterIngest(gap);
    this.notify();
  }

  afterIngest(gap) {
    clearTimeout(this.gapTimer);
    if (!gap) { this.gapTries = 0; return; }
    if (this.gapTries >= MAX_GAP_RETRIES) { this.needsReload = true; if (this.onNeedsReload) this.onNeedsReload(); return; }
    this.gapTries += 1;
    this.gapTimer = setTimeout(() => this.requestSync(), GAP_WAIT_MS);
  }

  dispose() { clearTimeout(this.gapTimer); this.listeners.clear(); }
}

class RealtimeClient {
  constructor() { this.socket = null; this.watches = new Map(); this.summaryListeners = new Set(); }

  start() {
    if (this.socket) return;
    const store = useRealtimeStore.getState();
    store.setStatus('connecting');
    // auth is a function so EVERY (re)connection attempt presents the current token
    this.socket = io(BASE, { auth: (cb) => cb({ token: useAuthStore.getState().token }), reconnectionDelayMax: 5000 });
    const s = this.socket;

    s.on('connect', () => {
      useRealtimeStore.getState().setStatus('live');
      this.watches.forEach((w) => w.join());   // missed-event recovery for every order being watched
      this.syncBroadcasts();                    // ...and for admin announcements
    });
    s.on('disconnect', (reason) => useRealtimeStore.getState().setStatus(reason === 'io client disconnect' ? 'offline' : 'reconnecting'));
    s.on('connect_error', (err) => {
      if (err && err.message === 'unauthorized') { this.stop(); useAuthStore.getState().logout(); return; } // token rejected: sign out
      useRealtimeStore.getState().setStatus('reconnecting');
    });
    s.on('auth:expired', () => { this.stop(); useAuthStore.getState().logout(); });
    s.on('order:event', (ev) => { const w = this.watches.get(ev.orderId); if (w) w.handle(ev); });
    s.on('order:access_revoked', ({ orderId, reason }) => { const w = this.watches.get(orderId); if (w) { w.revoked = reason; w.notify(); } });
    s.on('presence:update', ({ orderId, count }) => { const w = this.watches.get(orderId); if (w) { w.presence = count; w.notify(); } });
    s.on('order:summary', (summary) => this.summaryListeners.forEach((fn) => fn(summary)));
    s.on('broadcast:new', (b) => this.receiveBroadcast(b));
  }

  stop() {
    if (this.socket) { this.socket.removeAllListeners(); this.socket.disconnect(); }
    this.socket = null;
    this.watches.forEach((w) => w.dispose());
    this.watches.clear();
    useRealtimeStore.getState().reset();
  }

  watch(snapshot) {
    const old = this.watches.get(snapshot._id);
    if (old) old.dispose();
    const w = new Watch(this, snapshot);
    this.watches.set(snapshot._id, w);
    w.join();
    return w;
  }

  unwatch(orderId) {
    const w = this.watches.get(orderId);
    if (!w) return;
    w.dispose();
    this.watches.delete(orderId);
    if (this.socket && this.socket.connected) this.socket.emit('order:leave', { orderId, lastSeq: 0 });
  }

  onSummary(fn) { this.summaryListeners.add(fn); return () => this.summaryListeners.delete(fn); }

  receiveBroadcast(b) {
    useRealtimeStore.getState().addBroadcast(b);
    const prev = readSeq();
    if (prev === null || b.seq > prev) writeSeq(b.seq);
    useUiStore.getState().announce(`${b.severity === 'critical' ? 'Urgent announcement' : 'Announcement'} from ${b.createdByName}: ${b.title}. ${b.body}`);
  }

  syncBroadcasts() {
    if (!this.socket || !this.socket.connected) return;
    this.socket.emit('broadcast:sync', { lastSeq: readSeq() }, (res) => {
      if (!res || !res.ok) return;
      res.broadcasts.forEach((b) => this.receiveBroadcast(b));
      if (readSeq() === null || res.latestSeq > readSeq()) writeSeq(res.latestSeq);
    });
  }
}

export const realtime = new RealtimeClient();
