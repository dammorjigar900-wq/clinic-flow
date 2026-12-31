import { describe, it, expect } from 'vitest';
import { OrderSync, applyEvent } from '../realtime/orderSync';

const base = () => ({ _id: 'o1', status: 'requested', filled: 0, headcount: 2, seq: 1, assignments: [] });
const ev = (seq, type, data = {}) => ({ orderId: 'o1', seq, type, data: { status: 'requested', filled: 0, ...data }, actor: { name: 'Admin' }, createdAt: `2026-12-01T10:0${seq}:00Z` });
const w1 = { _id: 'w1', name: 'Ravi' };

describe('applyEvent (event -> order state)', () => {
  it('assigns, responds, checks in and out, removes', () => {
    let o = base();
    o = applyEvent(o, ev(2, 'worker_assigned', { worker: w1, payRate: 300 }));
    expect(o.assignments).toEqual([expect.objectContaining({ worker: w1, status: 'assigned', payRate: 300 })]);
    o = applyEvent(o, ev(3, 'worker_responded', { worker: w1, response: 'accepted', filled: 1 }));
    expect(o).toMatchObject({ seq: 3, filled: 1 });
    expect(o.assignments[0].status).toBe('accepted');
    o = applyEvent(o, ev(4, 'worker_checked_in', { worker: w1, at: '2026-12-02T09:00:00Z', status: 'in_progress', filled: 1 }));
    o = applyEvent(o, ev(5, 'worker_checked_out', { worker: w1, at: '2026-12-02T17:00:00Z', hours: 8, status: 'in_progress', filled: 1 }));
    expect(o.assignments[0]).toMatchObject({ status: 'checked_out', hours: 8 });
    o = applyEvent(o, ev(6, 'worker_removed', { worker: w1, filled: 0 }));
    expect(o.assignments).toEqual([]);
  });
  it('takes status and filled from every event, stamps staffedAt, and does not mutate the input', () => {
    const o = base();
    const next = applyEvent(o, ev(2, 'status_changed', { from: 'confirmed', to: 'staffed', status: 'staffed', filled: 2 }));
    expect(next).toMatchObject({ status: 'staffed', filled: 2, staffedAt: expect.any(String) });
    expect(o.status).toBe('requested');
  });
  it('a redacted placeholder only advances the sequence', () => {
    expect(applyEvent(base(), { seq: 2, type: 'redacted', data: null })).toEqual({ ...base(), seq: 2 });
  });
  it('creates an assignment the viewer has not seen yet (customer view has no payRate)', () => {
    const o = applyEvent(base(), ev(2, 'worker_assigned', { worker: w1 }));
    expect(o.assignments[0].payRate).toBeUndefined();
  });
});

describe('OrderSync (ordering, duplicates, gaps)', () => {
  it('applies the next event, ignores duplicates and old events', () => {
    const s = new OrderSync(base());
    expect(s.ingest(ev(2, 'note_added', { text: 'a' }))).toEqual({ applied: 1, gap: false });
    expect(s.ingest(ev(2, 'note_added', { text: 'a' }))).toEqual({ applied: 0, gap: false });
    expect(s.ingest(ev(1, 'status_changed'))).toEqual({ applied: 0, gap: false });
    expect(s.lastSeq).toBe(2);
    expect(s.applied.map((e) => e.seq)).toEqual([2]);
  });

  it('buffers out-of-order events, reports the gap, then applies everything in order once the hole is filled', () => {
    const s = new OrderSync(base());
    expect(s.ingest(ev(4, 'note_added'))).toEqual({ applied: 0, gap: true });
    expect(s.ingest(ev(3, 'note_added'))).toEqual({ applied: 0, gap: true });
    expect(s.lastSeq).toBe(1);
    expect(s.ingest(ev(2, 'note_added'))).toEqual({ applied: 3, gap: false }); // 2, then the buffered 3 and 4
    expect(s.applied.map((e) => e.seq)).toEqual([2, 3, 4]);
    expect(s.lastSeq).toBe(4);
  });

  it('ingestMany sorts a replay batch and reports whether a gap remains (even for an empty reply)', () => {
    const s = new OrderSync(base());
    expect(s.ingestMany([ev(4, 'note_added'), ev(2, 'note_added'), ev(3, 'note_added')])).toEqual({ applied: 3, gap: false });
    const t = new OrderSync(base());
    expect(t.ingestMany([ev(2, 'note_added'), ev(4, 'note_added')])).toEqual({ applied: 1, gap: true });
    const u = new OrderSync(base());
    u.ingest(ev(5, 'note_added'));
    expect(u.ingestMany([])).toEqual({ applied: 0, gap: true }); // an empty reply must not hide the hole
  });

  it('replay + live overlap is harmless (the same event arrives twice)', () => {
    const s = new OrderSync(base());
    s.ingestMany([ev(2, 'status_changed', { to: 'confirmed', status: 'confirmed' })]);
    s.ingest(ev(2, 'status_changed', { to: 'confirmed', status: 'confirmed' }));
    expect(s.applied).toHaveLength(1);
    expect(s.order.status).toBe('confirmed');
  });

  it('a new snapshot resets everything', () => {
    const s = new OrderSync(base());
    s.ingest(ev(3, 'note_added'));
    s.reset({ ...base(), seq: 9 });
    expect(s).toMatchObject({ lastSeq: 9, applied: [] });
    expect(s.pending.size).toBe(0);
  });
});
