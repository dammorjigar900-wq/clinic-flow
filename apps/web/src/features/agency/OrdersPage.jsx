import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { InfiniteList } from '../../components/InfiniteList';
import { EmptyState } from '../../components/States';
import { Modal } from '../../components/Modal';
import { TextField, TextAreaField, SelectField, FormErrors } from '../../components/Fields';
import { useInfiniteList } from '../../hooks/useInfiniteList';
import { useForm } from '../../hooks/useForm';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { agencyApi } from '../../api/agency';
import { realtime } from '../../realtime/client';
import { schemas } from '../../lib/shared';
import { STATUS_LABEL, fmtDateTime } from './format';

const toIso = (v) => { const d = new Date(v); return v && !Number.isNaN(d.getTime()) ? d.toISOString() : v; };
const statusOptions = Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }));

function NewOrderDialog({ onClose }) {
  const form = useForm({
    initial: { title: '', location: '', headcount: '', billRate: '', startsAt: '', endsAt: '', description: '' },
    schema: schemas.orderCreateSchema,
    prepare: (v) => ({ ...v, startsAt: toIso(v.startsAt), endsAt: toIso(v.endsAt) }), // datetime-local -> unambiguous ISO, same schema as the API
    onSubmit: async (data) => { const res = await agencyApi.createOrder(data); useUiStore.getState().toast({ kind: 'success', message: res?.queued ? 'Saved offline. It will be sent when you reconnect.' : 'Order placed. The agency has been notified.' }); onClose(); },
  });
  const f = (name) => ({ name, value: form.values[name], onChange: form.setField, error: form.errors[name] });
  return (
    <Modal title="New staffing order" onClose={onClose}>
      <form {...form.formProps} aria-label="New staffing order">
        <FormErrors errors={form.errors} formError={form.formError} />
        <TextField label="What do you need?" {...f('title')} data-autofocus placeholder="e.g. Warehouse loaders" />
        <TextField label="Location" {...f('location')} />
        <div className="grid2">
          <TextField label="Headcount" type="number" min="1" {...f('headcount')} />
          <TextField label="Bill rate (₹ per hour per person)" type="number" min="0" step="0.01" {...f('billRate')} />
        </div>
        <div className="grid2">
          <TextField label="Start" type="datetime-local" {...f('startsAt')} />
          <TextField label="End" type="datetime-local" {...f('endsAt')} />
        </div>
        <TextAreaField label="Notes (optional)" {...f('description')} />
        <div className="actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={form.submitting}>{form.submitting ? 'Placing…' : 'Place order'}</button>
        </div>
      </form>
    </Modal>
  );
}

function BroadcastDialog({ onClose }) {
  const form = useForm({
    initial: { title: '', body: '', audience: 'all', severity: 'info' },
    schema: schemas.broadcastSchema,
    onSubmit: async (data) => { const res = await agencyApi.sendBroadcast(data); useUiStore.getState().toast({ kind: 'success', message: res?.queued ? 'Saved offline. It will be sent when you reconnect.' : 'Broadcast sent.' }); onClose(); },
  });
  const f = (name) => ({ name, value: form.values[name], onChange: form.setField, error: form.errors[name] });
  return (
    <Modal title="Broadcast a message" onClose={onClose}>
      <form {...form.formProps} aria-label="Broadcast a message">
        <FormErrors errors={form.errors} formError={form.formError} />
        <TextField label="Title" {...f('title')} data-autofocus maxLength={80} />
        <TextAreaField label="Message" {...f('body')} />
        <div className="grid2">
          <SelectField label="Send to" {...f('audience')} options={[{ value: 'all', label: 'Everyone' }, { value: 'customers', label: 'Customers' }, { value: 'staff', label: 'Staff members' }]} />
          <SelectField label="Importance" {...f('severity')} options={[{ value: 'info', label: 'Information' }, { value: 'warning', label: 'Warning' }, { value: 'critical', label: 'Urgent' }]} />
        </div>
        <div className="actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={form.submitting}>{form.submitting ? 'Sending…' : 'Send now'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function OrdersPage() {
  const user = useAuthStore((s) => s.user);
  const [status, setStatus] = useState('');
  const [dialog, setDialog] = useState(null);
  const list = useInfiniteList((cursor) => agencyApi.listOrders({ cursor, limit: 10, status }), [status]);
  const known = useRef(new Set());
  known.current = new Set(list.items.map((o) => o._id));

  // Live rows: a summary for a row on screen patches it in place; an order we have not seen reloads page 1.
  useEffect(() => realtime.onSummary((s) => {
    if (s.removed) { list.patch((items) => items.filter((o) => o._id !== s.orderId)); return; }
    if (known.current.has(s.orderId)) list.patch((items) => items.map((o) => (o._id === s.orderId ? { ...o, title: s.title, status: s.status, filled: s.filled, headcount: s.headcount } : o)));
    else list.reload();
  }), [list.patch, list.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="page">
      <div className="board-head">
        <h1>{user.role === 'worker' ? 'My shifts' : 'Orders'}</h1>
        <div className="board-tools">
          <label className="inline-label">Status
            <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="">All</option>
              {statusOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          {user.role === 'admin' && <button type="button" className="btn" onClick={() => setDialog('broadcast')}>📣 Broadcast</button>}
          {user.role === 'customer' && <button type="button" className="btn btn--primary" onClick={() => setDialog('order')}>+ New order</button>}
        </div>
      </div>
      <InfiniteList
        {...list}
        onLoadMore={list.loadMore}
        onRetry={list.retry}
        label="Orders"
        listClassName="order-list"
        skeletons={4}
        empty={<EmptyState title="No orders yet">{user.role === 'customer' ? 'Place your first staffing order.' : user.role === 'worker' ? 'Shifts you are assigned to will appear here instantly.' : 'New orders will appear here as customers place them.'}</EmptyState>}
        renderItem={(o) => (
          <li key={o._id}>
            <Link to={`/orders/${o._id}`} className="order-row">
              <span className="order-main"><strong>{o.title}</strong><span className="muted">{o.location}{user.role === 'admin' ? ` · ${o.customer.name}` : ''}</span></span>
              <span className="muted">{fmtDateTime(o.startsAt)}</span>
              <span className="muted">{o.filled}/{o.headcount} filled</span>
              <span className={`badge badge--${o.status}`}>{STATUS_LABEL[o.status]}</span>
            </Link>
          </li>
        )}
      />
      {dialog === 'order' && <NewOrderDialog onClose={() => setDialog(null)} />}
      {dialog === 'broadcast' && <BroadcastDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
