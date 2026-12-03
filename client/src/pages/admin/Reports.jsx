// /admin/reports: the agency's reports (FR-REP-01..03, BRN-04). Every report has the same shape from the API:
// { title, period, columns, rows, totals, empty }, so one table shows them all. A branch administrator always
// sees their own branch; a super admin can pick a branch or online bookings.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { branchFilterOptions, useBranches } from '../../lib/useBranches.js';
import { Alert, Button, EmptyState, Input, Select, Spinner, Table, formatPrice } from '../../components/ui';
import { mark, tx } from '../../lib/text.js';

const pad = (n) => String(n).padStart(2, '0');
function thisMonth() {
  const d = new Date();
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return { from: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`, to: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(last)}` };
}

// Each tab: the API path and its own extra filters.
export const REPORTS = [
  {
    key: 'sales',
    label: mark('Sales'),
    path: '/reports/sales',
    options: [{ name: 'groupBy', label: mark('Group by'), values: [{ value: 'month', label: mark('Month') }, { value: 'day', label: mark('Day') }, { value: 'destination', label: mark('Destination') }] }],
  },
  { key: 'cancellations', label: mark('Cancellations'), path: '/reports/cancellations', options: [] },
  { key: 'occupancy', label: mark('Occupancy'), path: '/reports/occupancy', options: [] },
  { key: 'agents', label: mark('Sales by agent'), path: '/reports/agents', options: [] },
  { key: 'profit', label: mark('Profit by branch'), path: '/reports/profit', options: [] },
];

// linkPackages: only super admins can open the package editor (the catalog is head office's).
function ReportTable({ report, linkPackages }) {
  const cell = (c, v) => (c.money ? <span className="tabular-nums">{formatPrice(v)}</span> : c.align === 'right' ? <span className="tabular-nums">{v}</span> : v);
  const columns = report.columns.map((c) => ({ key: c.key, header: c.label, align: c.align, render: (r) => c.key === 'opportunity' && r.opportunity && linkPackages ? <Link className="font-semibold text-amber-800 underline" to={'/admin/catalog/packages/' + r.packageId + '#prices-title'}>{r.opportunity}</Link> : (r.isTotal ? <strong>{cell(c, r[c.key])}</strong> : cell(c, r[c.key])) }));
  const rows = [...report.rows.map((r, i) => ({ ...r, _id: i })), ...(report.rows.length ? [{ ...report.totals, isTotal: true, _id: 'total' }] : [])];
  return <Table columns={columns} rows={rows} rowKey="_id" caption={report.title} empty={report.empty ?? tx('Nothing in this period.')} />;
}

export default function Reports() {
  const { isSuper, branches } = useBranches();
  const [tab, setTab] = useState(REPORTS[0].key);
  // ENH-05 (KAN-110): the sales of one promo code (linked from /admin/promo-codes).
  const [promoCodeId, setPromoCodeId] = useState(() => new URLSearchParams(window.location.search).get('promoCodeId') ?? '');
  const [promo, setPromo] = useState({ loading: true, error: null, codes: [] });
  const [promoAttempt, setPromoAttempt] = useState(0);
  useEffect(() => {
    // Promo codes are head office's (#82): a branch administrator gets no promo filter at all.
    if (!isSuper) {
      setPromo({ loading: false, error: null, codes: [] });
      return undefined;
    }
    let live = true;
    setPromo({ loading: true, error: null, codes: [] });
    api('/promo-codes')
      .then((r) => live && setPromo({ loading: false, error: null, codes: r?.promoCodes ?? [] }))
      .catch((err) => live && setPromo({ loading: false, error: err.message, codes: [] }));
    return () => {
      live = false;
    };
  }, [isSuper, promoAttempt]);
  const [period, setPeriod] = useState(thisMonth());
  const [branchId, setBranchId] = useState('');
  const [extra, setExtra] = useState({});
  const [state, setState] = useState({ loading: true, error: null, report: null });
  const current = REPORTS.find((r) => r.key === tab);
  const params = new URLSearchParams({
    ...period,
    ...(branchId && { branchId }),
    ...(tab === 'sales' && promoCodeId && { promoCodeId }),
    ...Object.fromEntries(current.options.map((o) => [o.name, extra[o.name] ?? o.values[0].value])),
  }).toString();

  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api(`${current.path}?${params}`)
      .then((r) => live && setState({ loading: false, error: null, report: r.report }))
      .catch((err) => live && setState({ loading: false, error: err.message, report: null }));
    return () => {
      live = false;
    };
  }, [current.path, params]);

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Administration')}</p>
        <h1 className="mt-2 text-4xl">{tx('Reports')}</h1>
      </header>

      <div role="group" aria-label={tx('Report')} className="flex flex-wrap gap-2">
        {REPORTS.map((r) => (
          <Button key={r.key} size="sm" variant={tab === r.key ? 'primary' : 'secondary'} aria-pressed={tab === r.key} onClick={() => setTab(r.key)}>{tx(r.label)}</Button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
        <Input label={tx('From')} type="date" value={period.from} onChange={(e) => e.target.value && setPeriod((p) => ({ ...p, from: e.target.value }))} />
        <Input label={tx('To')} type="date" value={period.to} onChange={(e) => e.target.value && setPeriod((p) => ({ ...p, to: e.target.value }))} />
        {current.options.map((o) => (
          <Select key={o.name} label={o.label} value={extra[o.name] ?? o.values[0].value} onChange={(e) => setExtra((x) => ({ ...x, [o.name]: e.target.value }))} options={o.values} />
        ))}
        {isSuper && <Select label={tx('Branch')} value={branchId} onChange={(e) => setBranchId(e.target.value)} options={branchFilterOptions(branches)} />}
        {/* Shown whenever a code filter is active, even if the code list could not load, so it can always be cleared. */}
        {tab === 'sales' && (promo.codes.length > 0 || promoCodeId) && (
          <Select
            label={tx('Promo code')}
            value={promoCodeId}
            onChange={(e) => setPromoCodeId(e.target.value)}
            options={[
              { value: '', label: tx('All bookings') },
              ...promo.codes.map((c) => ({ value: String(c.id), label: c.code })),
              ...(promoCodeId && !promo.codes.some((c) => String(c.id) === promoCodeId) ? [{ value: promoCodeId, label: tx('Code #{{promoCodeId}}', { promoCodeId }) }] : []),
            ]}
          />
        )}
      </div>

      {tab === 'sales' && isSuper && (promo.loading ? (
          <Spinner label={tx('Loading promo code filters')} />
        ) : promo.error ? (
          <Alert
            tone="danger"
            title={tx('We could not load the promo code filter')}
            action={
              <Button size="sm" variant="secondary" onClick={() => setPromoAttempt((n) => n + 1)}>
                {tx('Try again')}
              </Button>
            }
          >
            {promo.error}
          </Alert>
        ) : promo.codes.length === 0 ? (
          <EmptyState title={tx('No promo codes to filter by')}>
            {tx('Promo codes will appear in the Sales filter after you create one on the Promo codes page.')}
          </EmptyState>
        ) : null)}

      {state.report && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" href={`/api/v1${current.path}?${params}&format=pdf`} download>{tx('Export PDF')}</Button>
          <Button size="sm" variant="secondary" href={`/api/v1${current.path}?${params}&format=csv`} download>{tx('Export CSV')}</Button>
        </div>
      )}

      {state.error ? (
        <Alert tone="danger" title={tx('We could not build this report')}>{state.error}</Alert>
      ) : state.report ? (
        <ReportTable report={state.report} linkPackages={isSuper} />
      ) : null}
    </div>
  );
}
