/**
 * Pure sequencing logic for one order's live state: no sockets, no React, fully unit-tested.
 *
 * Every event carries a per-order `seq` that the server allocates without gaps. So:
 *   seq <= lastSeq      -> already applied (duplicate from replay + live)      -> ignore
 *   seq == lastSeq + 1  -> next in line                                         -> apply, then drain anything buffered
 *   seq  > lastSeq + 1  -> something is missing                                 -> buffer it and ask the server to fill the gap
 * "redacted" placeholders (events this viewer may not read) only advance the sequence.
 */
export function applyEvent(order, ev) {
  if (ev.type === 'redacted' || !ev.data) return { ...order, seq: ev.seq };
  const d = ev.data;
  const next = { ...order, seq: ev.seq, status: d.status ?? order.status, filled: d.filled ?? order.filled, updatedAt: ev.createdAt };
  const upsert = (patch) => {
    const exists = order.assignments.some((a) => a.worker._id === d.worker._id);
    return exists
      ? order.assignments.map((a) => (a.worker._id === d.worker._id ? { ...a, ...patch } : a))
      : [...order.assignments, { worker: d.worker, ...patch }];
  };
  switch (ev.type) {
    case 'status_changed':
      if (d.to === 'staffed') next.staffedAt = ev.createdAt;
      if (d.to === 'completed') next.completedAt = ev.createdAt;
      break;
    case 'worker_assigned': next.assignments = upsert({ status: 'assigned', assignedAt: ev.createdAt, ...(d.payRate !== undefined ? { payRate: d.payRate } : {}) }); break;
    case 'worker_removed': next.assignments = order.assignments.filter((a) => a.worker._id !== d.worker._id); break;
    case 'worker_responded': next.assignments = upsert({ status: d.response, respondedAt: ev.createdAt }); break;
    case 'worker_checked_in': next.assignments = upsert({ status: 'checked_in', checkedInAt: d.at }); break;
    case 'worker_checked_out': next.assignments = upsert({ status: 'checked_out', checkedOutAt: d.at, hours: d.hours }); break;
    default: break; // note_added: shows in the timeline only
  }
  return next;
}

export class OrderSync {
  constructor(snapshot) { this.reset(snapshot); }

  reset(snapshot) {
    this.order = snapshot;
    this.lastSeq = snapshot.seq;
    this.pending = new Map();
    this.applied = []; // events applied since this snapshot, oldest first (the live part of the timeline)
  }

  /** Returns { applied: n, gap: boolean }. */
  ingest(ev) {
    if (ev.seq <= this.lastSeq) return { applied: 0, gap: this.pending.size > 0 };
    this.pending.set(ev.seq, ev);
    let applied = 0;
    while (this.pending.has(this.lastSeq + 1)) {
      const next = this.pending.get(this.lastSeq + 1);
      this.pending.delete(next.seq);
      this.order = applyEvent(this.order, next);
      this.lastSeq = next.seq;
      this.applied.push(next);
      applied += 1;
    }
    for (const seq of [...this.pending.keys()]) if (seq <= this.lastSeq) this.pending.delete(seq);
    return { applied, gap: this.pending.size > 0 };
  }

  ingestMany(events) {
    let applied = 0;
    [...events].sort((a, b) => a.seq - b.seq).forEach((ev) => { applied += this.ingest(ev).applied; });
    // The gap that matters is whatever is STILL buffered afterwards (an empty reply must not hide a hole).
    return { applied, gap: this.pending.size > 0 };
  }
}
