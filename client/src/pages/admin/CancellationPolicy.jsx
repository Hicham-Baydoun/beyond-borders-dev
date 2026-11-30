// /admin/cancellation-policy: the refund rules of Table 20 (FR-ADM-04). A change applies only to bookings made
// after it; existing bookings keep the rules that were in force when they were made. Head office (super admin)
// changes it; branch administrators see it.
import { useEffect, useState } from 'react';
import { cancellationPolicySchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Alert, Button, Input, Spinner, Table, useToast } from '../../components/ui';

const blank = { minDaysBefore: '', maxDaysBefore: '', refundPercent: '' };
const asText = (r) => ({ minDaysBefore: String(r.minDaysBefore), maxDaysBefore: r.maxDaysBefore === null ? '' : String(r.maxDaysBefore), refundPercent: String(r.refundPercent) });
const range = (r) => (r.maxDaysBefore === null ? `${r.minDaysBefore} days or more` : `${r.minDaysBefore} to ${r.maxDaysBefore} days`);
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'From the start (SRS default)');

export default function CancellationPolicy() {
  const { user } = useAuth();
  const canEdit = user.role === 'SUPER_ADMIN';
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, current: null, history: [] });
  const [rows, setRows] = useState([]);
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);

  const apply = (r) => {
    setState({ loading: false, error: null, current: r.current, history: r.history });
    setRows([...r.current.rules].sort((a, b) => b.minDaysBefore - a.minDaysBefore).map(asText));
  };
  useEffect(() => {
    api('/admin/cancellation-policy')
      .then(apply)
      .catch((err) => setState({ loading: false, error: err.message, current: null, history: [] }));
  }, []);

  const set = (i, k) => (e) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
  const save = async (e) => {
    e.preventDefault();
    const parsed = cancellationPolicySchema.safeParse({ rules: rows });
    if (!parsed.success) return setProblem(parsed.error.issues[0].message);
    setProblem(null);
    setSaving(true);
    try {
      const r = await api('/admin/cancellation-policy', { method: 'PUT', body: parsed.data });
      apply(r);
      toast.success('Policy saved', r.message);
    } catch (err) {
      setProblem(err.details?.rules?.[0] ?? err.message);
    } finally {
      setSaving(false);
    }
  };

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label="Loading the policy" /></div>;
  if (state.error) return <Alert tone="danger" title="We could not load the policy">{state.error}</Alert>;

  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">Administration</p>
        <h1 className="mt-2 text-4xl">Cancellation rules</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          How much of what was paid comes back when a customer cancels, by days before departure. A change applies to bookings made from then on; existing bookings keep their rules. A departure cancelled by the agency is always refunded in full.
        </p>
      </header>

      {canEdit ? (
        <form onSubmit={save} noValidate className="space-y-4 border border-primary-900/10 bg-surface p-6">
          <h2 className="text-2xl">Current rules</h2>
          {problem && <Alert tone="danger" title={problem} />}
          {rows.map((r, i) => (
            <div key={i} className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
              <Input label="From (days before)" type="number" min="0" value={r.minDaysBefore} onChange={set(i, 'minDaysBefore')} required />
              <Input label="To (empty = or more)" type="number" min="0" value={r.maxDaysBefore} onChange={set(i, 'maxDaysBefore')} />
              <Input label="Refund %" type="number" min="0" max="100" value={r.refundPercent} onChange={set(i, 'refundPercent')} required />
              <Button variant="ghost" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} disabled={rows.length === 1} aria-label={`Remove rule ${i + 1}`}>Remove</Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setRows((rs) => [...rs, { ...blank }])}>Add a rule</Button>
            <Button type="submit" loading={saving}>Save new rules</Button>
          </div>
          <p className="text-xs text-primary-500">The ranges must cover every day from 0 upward with no gaps or overlaps, and the longest one has no end.</p>
        </form>
      ) : (
        <section className="space-y-3">
          <h2 className="text-2xl">Current rules</h2>
          <Table
            columns={[{ key: 'range', header: 'Days before departure', render: range }, { key: 'pct', header: 'Refund', align: 'right', render: (r) => `${r.refundPercent}%` }]}
            rows={[...state.current.rules].sort((a, b) => b.minDaysBefore - a.minDaysBefore)}
            rowKey="minDaysBefore"
            caption="Current cancellation rules"
          />
          <p className="text-sm text-primary-600">Only head office can change the rules.</p>
        </section>
      )}

      <section className="space-y-3" aria-labelledby="history-title">
        <h2 id="history-title" className="text-2xl">History</h2>
        <Table
          columns={[
            { key: 'from', header: 'Valid from', render: (s) => when(s.validFrom) },
            { key: 'rules', header: 'Rules', render: (s) => <span className="whitespace-normal">{[...s.rules].sort((a, b) => b.minDaysBefore - a.minDaysBefore).map((r) => `${range(r)}: ${r.refundPercent}%`).join(' · ')}</span> },
          ]}
          rows={state.history.map((s) => ({ ...s, id: s.validFrom }))}
          caption="Policy history"
          empty="The SRS default rules apply (no change saved yet)."
        />
      </section>
    </div>
  );
}
