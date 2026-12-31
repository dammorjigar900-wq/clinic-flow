import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('socket.io-client', async () => (await import('../test/fakeSocket.js')).makeIoMock());
import { FakeSocket } from '../test/fakeSocket.js';
import { realtime } from '../realtime/client';
import { useRealtimeStore } from '../realtime/realtimeStore';
import { useAuthStore } from '../store/authStore';
import { useUiStore } from '../store/uiStore';

const order = (o = {}) => ({ _id: 'o1', title: 'Event staff', status: 'requested', filled: 0, headcount: 2, seq: 1, assignments: [], ...o });
const ev = (seq, type = 'note_added', data = {}) => ({ orderId: 'o1', seq, type, data: { text: `n${seq}`, status: 'requested', filled: 0, ...data }, actor: { name: 'Admin' }, createdAt: '2026-12-01T10:00:00Z' });
const status = () => useRealtimeStore.getState().status;
const sock = () => FakeSocket.last;

function boot() {
  useAuthStore.setState({ token: 'tok-1', user: { _id: 'u1', name: 'Asha', role: 'customer' } });
  realtime.start();
  sock().serverConnect();
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { realtime.stop(); vi.useRealTimers(); });

describe('connection lifecycle', () => {
  it('presents the CURRENT token on every connection attempt (auth is a function) and tracks status', () => {
    useAuthStore.setState({ token: 'tok-1', user: { _id: 'u1', role: 'customer' } });
    realtime.start();
    expect(status()).toBe('connecting');
    let sent; sock().opts.auth((a) => { sent = a; });
    expect(sent).toEqual({ token: 'tok-1' });
    useAuthStore.setState({ token: 'tok-2' });
    sock().opts.auth((a) => { sent = a; });
    expect(sent).toEqual({ token: 'tok-2' });
    sock().serverConnect();
    expect(status()).toBe('live');
    sock().serverDrop();
    expect(status()).toBe('reconnecting');
    sock().serverConnect();
    expect(status()).toBe('live');
  });

  it('a rejected token signs the user out; an expired token does too', () => {
    boot();
    sock().fire('connect_error', Object.assign(new Error('unauthorized'), { data: { message: 'Token expired' } }));
    expect(useAuthStore.getState().token).toBeNull();
    expect(status()).toBe('offline');

    boot();
    sock().fire('auth:expired');
    expect(useAuthStore.getState().token).toBeNull();
  });

  it('other connection errors just show "reconnecting" (the library retries by itself)', () => {
    boot();
    sock().fire('connect_error', new Error('xhr poll error'));
    expect(status()).toBe('reconnecting');
    expect(useAuthStore.getState().token).toBe('tok-1');
  });
});

describe('watching an order', () => {
  it('joins with the snapshot seq, applies the replay, then live events', () => {
    boot();
    sock().responders['order:join'] = () => ({ ok: true, snapshotRequired: false, latestSeq: 3, events: [ev(2), ev(3)] });
    const w = realtime.watch(order());
    expect(sock().sent('order:join')).toEqual([{ orderId: 'o1', lastSeq: 1 }]);
    expect(w.view().order.seq).toBe(3);
    sock().fire('order:event', ev(4, 'status_changed', { from: 'requested', to: 'confirmed', status: 'confirmed' }));
    expect(w.view().order).toMatchObject({ seq: 4, status: 'confirmed' });
  });

  it('notifies subscribers on every change and stops after unwatch', () => {
    boot();
    const w = realtime.watch(order());
    const seen = vi.fn();
    w.subscribe(seen);
    sock().fire('order:event', ev(2));
    expect(seen).toHaveBeenCalledTimes(1);
    realtime.unwatch('o1');
    expect(sock().sent('order:leave')).toEqual([{ orderId: 'o1', lastSeq: 0 }]);
    sock().fire('order:event', ev(3));
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('gives React a NEW applied array on every change (the sequencer mutates its own)', () => {
    boot();
    const w = realtime.watch(order());
    sock().fire('order:event', ev(2));
    const first = w.view().applied;
    sock().fire('order:event', ev(3));
    const second = w.view().applied;
    expect(second).not.toBe(first);
    expect(first.map((e) => e.seq)).toEqual([2]);
    expect(second.map((e) => e.seq)).toEqual([2, 3]);
  });

  it('RECONNECT RECOVERY: after a drop it re-joins from the last applied seq and catches up on what it missed', () => {
    boot();
    const w = realtime.watch(order());
    sock().fire('order:event', ev(2));
    sock().serverDrop();
    // meanwhile the server moved on to seq 5
    sock().responders['order:join'] = (p) => ({ ok: true, snapshotRequired: false, latestSeq: 5, events: [ev(3), ev(4), ev(5)].filter((e) => e.seq > p.lastSeq) });
    sock().serverConnect();
    expect(sock().sent('order:join').at(-1)).toEqual({ orderId: 'o1', lastSeq: 2 });
    expect(w.view().order.seq).toBe(5);
    expect(w.view().applied.map((e) => e.seq)).toEqual([2, 3, 4, 5]);
  });

  it('GAP: waits briefly, then asks the server for the missing events with order:sync', () => {
    boot();
    const w = realtime.watch(order());
    sock().responders['order:sync'] = (p) => ({ ok: true, snapshotRequired: false, latestSeq: 4, events: [ev(2), ev(3), ev(4)].filter((e) => e.seq > p.lastSeq) });
    sock().fire('order:event', ev(4));                // 2 and 3 are missing
    expect(w.view().order.seq).toBe(1);               // buffered, not applied out of order
    expect(sock().sent('order:sync')).toHaveLength(0); // give the missing events a moment to arrive on their own
    vi.advanceTimersByTime(450);
    expect(sock().sent('order:sync')).toEqual([{ orderId: 'o1', lastSeq: 1 }]);
    expect(w.view().order.seq).toBe(4);
  });

  it('a gap that fixes itself (the missing event arrives late) triggers no sync request', () => {
    boot();
    const w = realtime.watch(order());
    sock().fire('order:event', ev(3));
    sock().fire('order:event', ev(2));
    vi.advanceTimersByTime(1000);
    expect(w.view().order.seq).toBe(3);
    expect(sock().sent('order:sync')).toHaveLength(0);
  });

  it('gives up after a few failed gap fills and asks the page to reload its snapshot', () => {
    boot();
    const w = realtime.watch(order());
    const reload = vi.fn();
    w.onNeedsReload = reload;
    sock().responders['order:sync'] = () => ({ ok: true, snapshotRequired: false, latestSeq: 9, events: [] }); // never fills the hole
    sock().fire('order:event', ev(5));
    for (let i = 0; i < 5; i++) vi.advanceTimersByTime(500);
    expect(sock().sent('order:sync').length).toBe(3);
    expect(reload).toHaveBeenCalled();
    expect(w.view().needsReload).toBe(true);
  });

  it('snapshotRequired (gap too big, or client ahead) asks the page to reload', () => {
    boot();
    sock().responders['order:join'] = () => ({ ok: true, snapshotRequired: true, events: [], latestSeq: 900 });
    const w = realtime.watch(order());
    const reload = vi.fn();
    w.onNeedsReload = reload;
    sock().serverDrop(); sock().serverConnect();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a refused join is surfaced; access_revoked marks the watch and stops re-joining', () => {
    boot();
    sock().responders['order:join'] = () => ({ ok: false, error: { code: 'FORBIDDEN', message: 'You cannot access this order' } });
    const denied = realtime.watch(order());
    expect(denied.view().error).toBe('You cannot access this order');

    sock().responders['order:join'] = undefined;
    const w = realtime.watch(order({ _id: 'o2' }));
    sock().fire('order:access_revoked', { orderId: 'o2', reason: 'removed' });
    expect(w.view().revoked).toBe('removed');
    sock().serverDrop(); sock().serverConnect();
    expect(sock().sent('order:join').filter((p) => p.orderId === 'o2')).toHaveLength(1); // not re-joined
  });

  it('tracks how many people are watching', () => {
    boot();
    const w = realtime.watch(order());
    sock().fire('presence:update', { orderId: 'o1', count: 3 });
    expect(w.view().presence).toBe(3);
  });

  it('forwards dashboard summaries to subscribers', () => {
    boot();
    const fn = vi.fn();
    const off = realtime.onSummary(fn);
    sock().fire('order:summary', { orderId: 'o1', status: 'confirmed' });
    off();
    sock().fire('order:summary', { orderId: 'o1', status: 'staffed' });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('admin broadcasts', () => {
  const b = (seq, severity = 'info') => ({ seq, title: `T${seq}`, body: 'body', audience: 'all', severity, createdByName: 'Admin', createdAt: '2026-12-01T10:00:00Z' });

  it('first visit learns the position without flooding old announcements; live ones show and are announced', () => {
    boot();
    expect(sock().sent('broadcast:sync')).toEqual([{ lastSeq: null }]);
    sock().fire('broadcast:new', b(7, 'critical'));
    expect(useRealtimeStore.getState().broadcasts.map((x) => x.seq)).toEqual([7]);
    expect(useUiStore.getState().announcement).toMatch(/Urgent announcement from Admin: T7/);
    expect(localStorage.getItem('clinic-flow-bseq-u1')).toBe('7');
  });

  it('after a reconnect it asks for everything since the last seq it saw and ignores duplicates', () => {
    boot();
    sock().fire('broadcast:new', b(1));
    sock().serverDrop();
    sock().responders['broadcast:sync'] = () => ({ ok: true, broadcasts: [b(1), b(2), b(3)], latestSeq: 3 });
    sock().serverConnect();
    expect(sock().sent('broadcast:sync').at(-1)).toEqual({ lastSeq: 1 });
    expect(useRealtimeStore.getState().broadcasts.map((x) => x.seq)).toEqual([3, 2, 1]);
    expect(localStorage.getItem('clinic-flow-bseq-u1')).toBe('3');
  });
});
