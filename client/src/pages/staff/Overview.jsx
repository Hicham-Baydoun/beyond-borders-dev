// Figures at the top of /admin (GET /reports/overview).
// - Super admin: company money for the period, the team, and a table of every branch.
// - Branch administrator: their own branch only.
// Money and profit come from the profit report (BRN-04, /admin/reports has the full table and exports).
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Select, Spinner, Table, formatPrice } from '../../components/ui';
import { mark, tx } from '../../lib/text.js';

const PERIODS = [
  { value: 'month', label: mark('This month') },
  { value: 'lastMonth', label: mark('Last month') },
  { value: 'year', label: mark('This year') },
];

// Tiles round to whole dollars, and go compact above $100k so they never overflow ($1.2M, $480K).
// The exact amount (formatPrice) is in the tooltip.
const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
const tileUsd = (v) => (Math.abs(Number(v)) >= 100_000 ? compactUsd.format(Number(v)) : formatPrice(Math.round(Number(v))));

const dateLabel = (iso) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// One headline figure: label, value, and a short line under it.
function StatTile({ label, value, title, note }) {
  return (
    <div className="border border-primary-900/10 bg-surface p-5">
      <p className="text-sm text-primary-600">{tx(label)}</p>
      <p className="mt-2 font-sans text-3xl font-semibold tabular-nums text-primary-900" title={title}>
        {value}
      </p>
      {note && <p className="mt-1 text-xs text-primary-500">{note}</p>}
    </div>
  );
}

const branchColumns = [
  {
    key: 'name',
    header: mark('Branch'),
    render: (b) => (
      <span className="block">
        <span className="block font-medium text-primary-900">{b.name}</span>
        <span className="block text-xs text-primary-500">{b.city}</span>
      </span>
    ),
  },
  { key: 'administrators', header: mark('Administrators'), align: 'right', render: (b) => b.administrators },
  { key: 'agents', header: mark('Agents'), align: 'right', render: (b) => b.agents },
  { key: 'invitationsPending', header: mark('Invitations pending'), align: 'right', render: (b) => b.invitationsPending },
  { key: 'sales', header: mark('Sales'), align: 'right', render: (b) => formatPrice(b.sales) },
  {
    key: 'netProfit',
    header: mark('Net profit'),
    align: 'right',
    render: (b) => formatPrice(b.netProfit),
  },
  {
    key: 'active',
    header: mark('Status'),
    render: (b) => (b.active ? <Badge tone="success" icon="✓">{tx('Open')}</Badge> : <Badge tone="neutral" icon="–">{tx('Closed')}</Badge>),
  },
];

export default function Overview({ branchName }) {
  const [period, setPeriod] = useState('month');
  const [state, setState] = useState({ loading: true, error: null, data: null });

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api(`/reports/overview?period=${period}`)
      .then((data) => setState({ loading: false, error: null, data }))
      .catch((err) => setState({ loading: false, error: err.message, data: null }));
  }, [period]);
  useEffect(load, [load]);

  const d = state.data;
  const company = d?.scope === 'COMPANY';

  return (
    <section aria-labelledby="overview-title" className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="overview-title" className="text-3xl">
            {company || !d ? tx('Head office overview') : tx('{{branchName}} at a glance', { branchName })}
          </h2>
          {d && (
            <p className="mt-1 text-sm text-primary-500">
              {tx('{{from}} to {{to}}, Beirut time', { from: dateLabel(d.period.from), to: dateLabel(d.period.to) })}
            </p>
          )}
        </div>
        <Select label={tx('Period')} value={period} onChange={(e) => setPeriod(e.target.value)} options={PERIODS} />
      </div>

      {state.loading && !d ? (
        <div className="flex justify-center py-10"><Spinner label={tx('Loading the overview')} /></div>
      ) : state.error || !d ? (
        // !d: the answer was cut off (api() gives null for a body it cannot read); never render the tiles without it.
        <Alert tone="danger" title={tx('We could not load the figures')} action={<Button size="sm" variant="secondary" onClick={load}>{tx('Try again')}</Button>}>
          {state.error || tx('The figures did not arrive in full.')}
        </Alert>
      ) : (
        <>
          <div>
            <h3 className="eyebrow font-sans text-primary-500">{tx('Money')}</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <StatTile label={tx('Sales')} value={tileUsd(d.money.sales)} title={formatPrice(d.money.sales)} note={tx('{{paidBookings}} paid bookings', { paidBookings: d.money.paidBookings })} />
              <StatTile label={tx('Refunds')} value={tileUsd(d.money.refunds)} title={formatPrice(d.money.refunds)} note={tx('Completed refunds')} />
              <StatTile label={tx('Revenue')} value={tileUsd(d.money.revenue)} title={formatPrice(d.money.revenue)} note={tx('Sales minus refunds')} />
              <StatTile label={tx('Gross profit')} value={tileUsd(d.profit.grossProfit)} title={formatPrice(d.profit.grossProfit)} note={d.profit.costMissing ? tx('Cost missing for {{costMissing}} travelers', { costMissing: d.profit.costMissing }) : tx('Revenue minus trip costs')} />
              <StatTile label={tx('Net profit')} value={tileUsd(d.profit.netProfit)} title={formatPrice(d.profit.netProfit)} note={tx('Gross profit minus branch expenses')} />
              <StatTile label={tx('Expenses')} value={tileUsd(d.profit.expenses)} title={formatPrice(d.profit.expenses)} note={tx('Rent, salaries and other costs')} />
            </div>
          </div>

          <div>
            <h3 className="eyebrow font-sans text-primary-500">{tx('Team and trips')}</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {company && <StatTile label={tx('Open branches')} value={d.team.openBranches} note={d.team.superAdmins === 1 ? tx('1 super admin at head office') : tx('{{superAdmins}} super admins at head office', { superAdmins: d.team.superAdmins })} />}
              <StatTile label={tx('Branch administrators')} value={d.team.administrators} />
              <StatTile label={tx('Travel agents')} value={d.team.agents} note={d.team.invitationsPending ? tx('{{invitationsPending}} still to set a password', { invitationsPending: d.team.invitationsPending }) : tx('Everyone has logged in')} />
              <StatTile label={tx('Departures in the next 30 days')} value={d.departuresNext30Days} note={tx('Open departures, all branches')} />
            </div>
          </div>

          {company && (
            <div>
              <h3 className="eyebrow font-sans text-primary-500">{tx('Branches')}</h3>
              <div className="mt-3">
                <Table columns={branchColumns} rows={d.branches} caption={tx('Branches compared')} empty={tx('No branches yet. Open one on the Branches page.')} />
              </div>
              <p className="mt-2 text-xs text-primary-500">
                {tx('Sales and profit per branch fill in once bookings record their branch (KAN-95) and costs are entered (KAN-97, KAN-98).')}
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
