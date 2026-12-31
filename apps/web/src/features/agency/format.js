export const STATUS_LABEL = { requested: 'Requested', confirmed: 'Confirmed', staffed: 'Fully staffed', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' };
export const ASSIGNMENT_LABEL = { assigned: 'Awaiting reply', accepted: 'Accepted', declined: 'Declined', checked_in: 'On shift', checked_out: 'Shift done' };
export const STATUS_FLOW = ['requested', 'confirmed', 'staffed', 'in_progress', 'completed'];

const dt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
export const fmtDateTime = (v) => (v ? dt.format(new Date(v)) : '');
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
export const inr = (n) => money.format(n ?? 0);

/** One human sentence per event, used by the live timeline. */
export function describeEvent(ev) {
  const d = ev.data || {};
  const who = d.worker && d.worker.name;
  switch (ev.type) {
    case 'status_changed':
      if (!d.from) return 'Order placed';
      return `${STATUS_LABEL[d.from]} → ${STATUS_LABEL[d.to]}${d.auto ? ' (automatic)' : ''}`;
    case 'worker_assigned': return `${who} was assigned`;
    case 'worker_removed': return `${who} was removed`;
    case 'worker_responded': return `${who} ${d.response} the shift`;
    case 'worker_checked_in': return `${who} checked in`;
    case 'worker_checked_out': return `${who} checked out (${d.hours} h)`;
    case 'note_added': return `Update: ${d.text}`;
    default: return ev.type;
  }
}
