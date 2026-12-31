import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { InfiniteList } from '../../components/InfiniteList';
import { Skeleton, ErrorState } from '../../components/States';
import { TextField, SelectField, FormErrors } from '../../components/Fields';
import { useInfiniteList } from '../../hooks/useInfiniteList';
import { useForm } from '../../hooks/useForm';
import { useLiveOrder } from '../../realtime/useLiveOrder';
import { useOptimistic } from '../../hooks/useOptimistic';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { agencyApi } from '../../api/agency';
import { schemas, ORDER_TRANSITIONS, ORDER_CUSTOMER_CANCELLABLE } from '../../lib/shared';
import { STATUS_LABEL, ASSIGNMENT_LABEL, STATUS_FLOW, fmtDateTime, inr, describeEvent } from './format';

const TRANSITION_LABEL = { confirmed: 'Confirm order', in_progress: 'Start order', completed: 'Complete order', cancelled: 'Cancel order' };

const RESPONSE = { accept: 'accepted', decline: 'declined', check_in: 'checked_in', check_out: 'checked_out' };
const toStatus = (status) => (o) => ({ ...o, status });

function CancelButton({ onConfirm, busy }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className="btn btn--danger-outline" onClick={() => setSure(true)}>Cancel order</button>;
  return (
    <span className="confirm-inline" role="group" aria-label="Confirm cancellation">
      <span>Cancel this order?</span>
      <button type="button" className="btn btn--danger" disabled={busy} onClick={onConfirm}>Yes, cancel it</button>
      <button type="button" className="btn btn--ghost" onClick={() => setSure(false)}>Keep it</button>
    </span>
  );
}

function AdminPanel({ order, busy, run }) {
  const [workers, setWorkers] = useState([]);
  useEffect(() => { agencyApi.listWorkers({ limit: 50 }).then((r) => setWorkers(r.data)).catch(() => {}); }, []);
  const assigned = new Set(order.assignments.map((a) => a.worker._id));
  const closed = ['completed', 'cancelled'].includes(order.status);

  const assign = useForm({
    initial: { worker: '', payRate: '' },
    schema: schemas.assignWorkerSchema,
    onSubmit: async (data) => { await agencyApi.assignWorker(order._id, data); assign.setField('payRate', ''); assign.setField('worker', ''); },
  });
  const note = useForm({
    initial: { text: '' },
    schema: schemas.orderNoteSchema,
    onSubmit: async (data) => { await agencyApi.addNote(order._id, data.text); note.setField('text', ''); },
  });

  return (
    <section className="panel" aria-label="Agency controls">
      <h2>Agency controls</h2>
      <div className="btn-row">
        {ORDER_TRANSITIONS[order.status].filter((to) => to !== 'cancelled').map((to) => (
          <button key={to} type="button" className="btn btn--primary" disabled={busy} onClick={() => run(toStatus(to), () => agencyApi.transition(order._id, to))}>{TRANSITION_LABEL[to]}</button>
        ))}
        {ORDER_TRANSITIONS[order.status].includes('cancelled') && <CancelButton busy={busy} onConfirm={() => run(toStatus('cancelled'), () => agencyApi.transition(order._id, 'cancelled'))} />}
      </div>
      {!closed && (
        <form {...assign.formProps} aria-label="Assign a worker" className="inline-form">
          <FormErrors errors={assign.errors} formError={assign.formError} />
          <SelectField label="Worker" name="worker" value={assign.values.worker} onChange={assign.setField} error={assign.errors.worker} placeholder="Choose a worker"
            options={workers.filter((w) => !assigned.has(w._id)).map((w) => ({ value: w._id, label: w.name }))} />
          <TextField label="Pay rate (₹ per hour)" name="payRate" type="number" min="0" step="0.01" value={assign.values.payRate} onChange={assign.setField} error={assign.errors.payRate} />
          <button type="submit" className="btn" disabled={assign.submitting}>Assign</button>
        </form>
      )}
      <form {...note.formProps} aria-label="Post an update" className="inline-form">
        <TextField label="Post an update everyone on this order will see" name="text" value={note.values.text} onChange={note.setField} error={note.errors.text} maxLength={300} />
        <button type="submit" className="btn" disabled={note.submitting}>Post update</button>
      </form>
    </section>
  );
}

function WorkerPanel({ order, busy, run }) {
  const mine = order.assignments[0];
  if (!mine) return null;
  const open = ['requested', 'confirmed', 'staffed'].includes(order.status);
  const act = (action) => run((x) => ({ ...x, assignments: x.assignments.map((a, i) => (i === 0 ? { ...a, status: RESPONSE[action] } : a)) }), () => agencyApi.myAssignment(order._id, action));
  return (
    <section className="panel" aria-label="My shift">
      <h2>My shift</h2>
      <p>Status: <strong>{ASSIGNMENT_LABEL[mine.status]}</strong>{mine.payRate !== undefined && <> · Pay {inr(mine.payRate)} per hour</>}{mine.status === 'checked_out' && <> · {mine.hours} h worked</>}</p>
      <div className="btn-row">
        {mine.status === 'assigned' && open && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => act('accept')}>Accept shift</button>}
        {['assigned', 'accepted'].includes(mine.status) && open && <button type="button" className="btn btn--danger-outline" disabled={busy} onClick={() => act('decline')}>Decline</button>}
        {mine.status === 'accepted' && order.status === 'in_progress' && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => act('check_in')}>Check in</button>}
        {mine.status === 'checked_in' && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => act('check_out')}>Check out</button>}
      </div>
      {mine.status === 'accepted' && order.status !== 'in_progress' && <p className="muted">You can check in once the agency starts the order.</p>}
    </section>
  );
}

function OrderLive({ snapshot, onReload }) {
  const user = useAuthStore((s) => s.user);
  const live = useLiveOrder(snapshot, onReload);
  const { view: order, busy, run } = useOptimistic(live.order);
  const events = useInfiniteList((cursor) => agencyApi.listEvents(snapshot._id, { cursor, limit: 10 }), [snapshot]);

  // Screen readers hear every live change as it lands.
  const announced = useRef(0);
  useEffect(() => {
    const last = live.applied[live.applied.length - 1];
    if (live.applied.length > announced.current && last && last.type !== 'redacted') useUiStore.getState().announce(`${order.title}: ${describeEvent(last)}`);
    announced.current = live.applied.length;
  }, [live.applied, order.title]);

  // Timeline = live events (applied since the snapshot) merged with the history fetched from the server, newest first.
  const rows = useMemo(() => {
    const bySeq = new Map();
    live.applied.forEach((e) => bySeq.set(e.seq, e));
    events.items.forEach((e) => { if (!bySeq.has(e.seq)) bySeq.set(e.seq, e); });
    return [...bySeq.values()].sort((a, b) => b.seq - a.seq).filter((e) => e.type !== 'redacted');
  }, [live.applied, events.items]);

  const step = STATUS_FLOW.indexOf(order.status);
  return (
    <div className="page">
      <p className="crumb"><Link to="/orders">{user.role === 'worker' ? 'My shifts' : 'Orders'}</Link> / </p>
      <div className="board-head">
        <h1>{order.title}</h1>
        <div className="board-tools">
          <span className={`badge badge--${order.status}`} data-testid="order-status">{STATUS_LABEL[order.status]}</span>
          {live.presence > 1 && <span className="muted" aria-label={`${live.presence} people are viewing this order`}>👀 {live.presence} viewing</span>}
        </div>
      </div>

      {live.revoked && <div role="alert" className="banner banner--warn">You no longer have access to this order ({live.revoked}). <Link to="/orders">Back to orders</Link></div>}
      {live.error && <div role="alert" className="banner banner--warn">Live updates are not available for this order: {live.error}</div>}

      {order.status !== 'cancelled' && (
        <ol className="stepper" aria-label="Order progress">
          {STATUS_FLOW.map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'current' : ''} aria-current={i === step ? 'step' : undefined}>{STATUS_LABEL[s]}</li>)}
        </ol>
      )}

      <div className="order-grid">
        <section className="panel" aria-label="Order details">
          <h2>Details</h2>
          <dl className="details">
            <dt>Location</dt><dd>{order.location}</dd>
            <dt>When</dt><dd>{fmtDateTime(order.startsAt)} to {fmtDateTime(order.endsAt)}</dd>
            {user.role === 'admin' && <><dt>Customer</dt><dd>{order.customer.name}</dd></>}
            <dt>Staffing</dt><dd><strong>{order.filled}</strong> of {order.headcount} confirmed</dd>
            {order.billRate !== undefined && <><dt>Bill rate</dt><dd>{inr(order.billRate)} per hour per person</dd></>}
            {order.description && <><dt>Notes</dt><dd>{order.description}</dd></>}
          </dl>
        </section>

        {user.role !== 'worker' && (
          <section className="panel" aria-label="Staff on this order">
            <h2>Staff</h2>
            {order.assignments.length === 0 ? <p className="muted">No one assigned yet.</p> : (
              <table>
                <caption className="sr-only">Staff assigned to this order</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Status</th><th scope="col">Hours</th>{user.role === 'admin' && <><th scope="col">Pay / hour</th><th scope="col"><span className="sr-only">Actions</span></th></>}</tr></thead>
                <tbody>
                  {order.assignments.map((a) => (
                    <tr key={a.worker._id}>
                      <th scope="row">{a.worker.name}</th>
                      <td>{ASSIGNMENT_LABEL[a.status]}</td>
                      <td>{a.status === 'checked_out' ? a.hours : '–'}</td>
                      {user.role === 'admin' && (
                        <>
                          <td>{inr(a.payRate)}</td>
                          <td>{['assigned', 'accepted', 'declined'].includes(a.status) && <button type="button" className="btn btn--ghost btn--small" disabled={busy} aria-label={`Remove ${a.worker.name}`} onClick={() => run((x) => ({ ...x, assignments: x.assignments.filter((y) => y.worker._id !== a.worker._id) }), () => agencyApi.removeWorker(order._id, a.worker._id))}>Remove</button>}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}
      </div>

      {user.role === 'admin' && <AdminPanel order={order} busy={busy} run={run} />}
      {user.role === 'worker' && !live.revoked && <WorkerPanel order={order} busy={busy} run={run} />}
      {user.role === 'customer' && ORDER_CUSTOMER_CANCELLABLE.includes(order.status) && (
        <section className="panel" aria-label="Order options"><CancelButton busy={busy} onConfirm={() => run(toStatus('cancelled'), () => agencyApi.transition(order._id, 'cancelled'))} /></section>
      )}

      <section className="panel" aria-label="Timeline">
        <h2>Timeline <span className="live-pill">live</span></h2>
        <InfiniteList
          {...events}
          items={rows}
          onLoadMore={events.loadMore}
          onRetry={events.retry}
          label="Order timeline"
          listClassName="activity"
          empty={<p className="muted">Nothing has happened yet.</p>}
          renderItem={(e) => (
            <li key={e.seq}>
              <p>{describeEvent(e)}</p>
              <time dateTime={e.createdAt}>{fmtDateTime(e.createdAt)}{e.actor ? ` · ${e.actor.name}` : ''}</time>
            </li>
          )}
        />
      </section>
    </div>
  );
}

export default function OrderPage() {
  const { orderId } = useParams();
  const [state, setState] = useState({ status: 'loading', order: null, error: null });
  const load = useCallback(async () => {
    try { const res = await agencyApi.getOrder(orderId); setState({ status: 'ready', order: res.data, error: null }); }
    catch (e) { setState({ status: 'error', order: null, error: e.message }); }
  }, [orderId]);
  useEffect(() => { setState({ status: 'loading', order: null, error: null }); load(); }, [load]);

  if (state.status === 'loading') return <div className="page"><Skeleton count={4} label="Loading order" /></div>;
  if (state.status === 'error') return <div className="page"><ErrorState message={state.error} onRetry={load} /><p><Link to="/orders">Back to orders</Link></p></div>;
  return <OrderLive snapshot={state.order} onReload={load} />;
}
