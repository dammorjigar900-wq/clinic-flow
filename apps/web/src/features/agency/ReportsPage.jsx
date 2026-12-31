import { useEffect, useState } from 'react';
import { Skeleton, ErrorState, EmptyState } from '../../components/States';
import { agencyApi } from '../../api/agency';
import { useAuthStore } from '../../store/authStore';
import { schemas, validate } from '../../lib/shared';
import { STATUS_LABEL, inr } from './format';

const TABS = { admin: ['payroll', 'billing', 'pipeline'], worker: ['payroll'], customer: ['billing', 'pipeline'] };
const TITLE = {
  admin: { payroll: 'Payroll', billing: 'Billing', pipeline: 'Pipeline' },
  worker: { payroll: 'My earnings' },
  customer: { billing: 'My billing', pipeline: 'My orders' },
};

function Table({ caption, head, rows, totals }) {
  return (
    <div className="table-wrap">
      <table>
        <caption>{caption}</caption>
        <thead><tr>{head.map((h) => <th key={h.key} scope="col" className={h.num ? 'num' : ''}>{h.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{head.map((h, j) => (j === 0 ? <th key={h.key} scope="row">{r[h.key]}</th> : <td key={h.key} className={h.num ? 'num' : ''}>{h.fmt ? h.fmt(r[h.key]) : r[h.key]}</td>))}</tr>
          ))}
        </tbody>
        {totals && <tfoot><tr>{head.map((h, j) => (j === 0 ? <th key={h.key} scope="row">Total</th> : <td key={h.key} className={h.num ? 'num' : ''}>{totals[h.key] === undefined ? '' : h.fmt ? h.fmt(totals[h.key]) : totals[h.key]}</td>))}</tr></tfoot>}
      </table>
    </div>
  );
}

const PAYROLL = [{ key: 'name', label: 'Worker' }, { key: 'shifts', label: 'Shifts', num: true }, { key: 'orders', label: 'Orders', num: true }, { key: 'hours', label: 'Hours', num: true }, { key: 'gross', label: 'Gross pay', num: true, fmt: inr }];
const billingHead = (admin) => [{ key: 'name', label: 'Customer' }, { key: 'orders', label: 'Orders', num: true }, { key: 'hours', label: 'Hours', num: true }, { key: 'billable', label: 'Billable', num: true, fmt: inr },
  ...(admin ? [{ key: 'cost', label: 'Worker cost', num: true, fmt: inr }, { key: 'margin', label: 'Margin', num: true, fmt: inr }] : [])];

export default function ReportsPage() {
  const user = useAuthStore((s) => s.user);
  const tabs = TABS[user.role] || [];
  const [tab, setTab] = useState(tabs[0]);
  const [range, setRange] = useState({ from: '', to: '' });
  const [loaded, setLoaded] = useState({ status: 'loading', tab });
  // A result belongs to the tab it was fetched for; right after switching tabs the old one must not be rendered under the new one.
  const result = loaded.tab === tab ? loaded : { status: 'loading' };
  const check = validate(schemas.reportQuerySchema, range); // the same rule the API applies

  useEffect(() => {
    if (!tab || !check.success) return undefined;
    let live = true;
    setLoaded({ status: 'loading', tab });
    agencyApi.report(tab, check.data).then((r) => live && setLoaded({ status: 'ready', tab, ...r })).catch((e) => live && setLoaded({ status: 'error', tab, error: e.message }));
    return () => { live = false; };
  }, [tab, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!tab) return <div className="page"><EmptyState title="No reports for your account" /></div>;
  const title = (TITLE[user.role] || {})[tab];
  return (
    <div className="page">
      <div className="board-head"><h1>Reports</h1></div>
      <div className="tabs" role="tablist" aria-label="Reports">
        {tabs.map((t) => <button key={t} type="button" role="tab" aria-selected={t === tab} className={t === tab ? 'tab tab--on' : 'tab'} onClick={() => setTab(t)}>{TITLE[user.role][t]}</button>)}
      </div>
      <form className="range" onSubmit={(e) => e.preventDefault()} aria-label="Date range" noValidate>
        <div className={`field ${check.errors.from ? 'field--error' : ''}`}><label htmlFor="rep-from">From</label><input id="rep-from" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} aria-invalid={check.errors.from ? 'true' : undefined} />{check.errors.from && <p className="field-error">{check.errors.from}</p>}</div>
        <div className={`field ${check.errors.to ? 'field--error' : ''}`}><label htmlFor="rep-to">To</label><input id="rep-to" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} aria-invalid={check.errors.to ? 'true' : undefined} />{check.errors.to && <p className="field-error">{check.errors.to}</p>}</div>
        <p className="muted small">Leave blank for the last 30 days. Every figure is calculated by the database.</p>
      </form>

      {result.status === 'loading' && <Skeleton count={3} label="Loading report" />}
      {result.status === 'error' && <ErrorState message={result.error} />}
      {result.status === 'ready' && tab === 'payroll' && (result.data.length === 0 ? <EmptyState title="No paid shifts in this period" /> : <Table caption={title} head={PAYROLL} rows={result.data} totals={result.totals} />)}
      {result.status === 'ready' && tab === 'billing' && (result.data.length === 0 ? <EmptyState title="Nothing billed in this period" /> : <Table caption={title} head={billingHead(user.role === 'admin')} rows={result.data} totals={result.totals} />)}
      {result.status === 'ready' && tab === 'pipeline' && (
        <div className="stats">
          <section className="panel" aria-label="Orders by status"><h2>Orders by status</h2>
            {result.data.byStatus.length === 0 ? <p className="muted">No orders in this period.</p> : <ul className="plain">{result.data.byStatus.map((s) => <li key={s.status}><span className={`badge badge--${s.status}`}>{STATUS_LABEL[s.status]}</span> <strong>{s.count}</strong></li>)}</ul>}
          </section>
          <section className="panel" aria-label="How full active orders are"><h2>Fill rate (active orders)</h2><p className="big">{result.data.fill.fillRatePct}%</p><p className="muted">{result.data.fill.filled} of {result.data.fill.headcount} positions confirmed across {result.data.fill.orders} orders</p></section>
          <section className="panel" aria-label="Time to staff"><h2>Average time to fully staff</h2><p className="big">{result.data.timeToStaff.avgHours} h</p><p className="muted">based on {result.data.timeToStaff.orders} orders</p></section>
        </div>
      )}
    </div>
  );
}
