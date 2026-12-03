// /admin/invoice-forms (super admins): the invoice forms head office designs, and which branch prints with which.
// A booking made at a branch, and an online booking of that branch's customer, print with the branch's form; a branch
// set to "Default form", and a customer with no branch, use the default form; with no default form, the standard
// (built-in) invoice. Branch staff never see this page: their invoices simply come out with their branch's form.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, ConfirmDialog, Spinner, Table, useToast } from '../../components/ui';
import { tx } from '../../lib/text.js';

const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const selectClass = 'min-h-11 w-full min-w-[12rem] border border-primary-900/25 bg-surface px-3 text-sm text-primary-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-900/30 disabled:opacity-60';

export default function InvoiceForms() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, forms: [], branches: [] });
  const [saving, setSaving] = useState(null); // 'default' or a branch id
  const [deleting, setDeleting] = useState(null); // the form to confirm
  const [busyDelete, setBusyDelete] = useState(false);

  const load = useCallback(() => {
    api('/admin/invoice-forms')
      .then((d) => setState({ loading: false, error: null, forms: d.forms, branches: d.branches }))
      .catch((err) => setState((s) => ({ ...s, loading: false, error: err.message })));
  }, []);
  useEffect(load, [load]);

  async function change(key, path, formId) {
    setSaving(key);
    try {
      const r = await api(path, { method: 'PUT', body: { formId: formId ? Number(formId) : null } });
      toast.success(tx('Saved'), r.message);
      load();
    } catch (err) {
      toast.error('Could not save', err.message);
    } finally {
      setSaving(null);
    }
  }

  async function remove() {
    setBusyDelete(true);
    try {
      const r = await api(`/admin/invoice-forms/${deleting.id}`, { method: 'DELETE' });
      toast.success(tx('Form deleted'), r.message);
      setDeleting(null);
      load();
    } catch (err) {
      toast.error('Could not delete the form', err.message);
    } finally {
      setBusyDelete(false);
    }
  }

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label={tx('Loading the invoice forms')} /></div>;
  if (state.error) return <Alert tone="danger" title={tx('We could not load the invoice forms')}>{state.error}</Alert>;

  const { forms, branches } = state;
  const defaultForm = forms.find((f) => f.isDefault) ?? null;
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const formOptions = forms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>);

  const formColumns = [
    { key: 'name', header: tx('Form'), render: (f) => <Link className="font-medium text-primary-900 underline-offset-2 hover:underline" to={`/admin/invoice-forms/${f.id}`}>{f.name}</Link> },
    {
      key: 'used',
      header: tx('Printed by'),
      render: (f) => (
        <span className="flex flex-wrap items-center gap-1">
          {f.isDefault && <Badge tone="success">{tx('Default form')}</Badge>}
          {f.branchIds.map((id) => branchName.get(id)).filter(Boolean).join(', ') || (!f.isDefault && <span className="text-primary-500">{tx('No branch yet')}</span>)}
        </span>
      ),
    },
    { key: 'changed', header: tx('Last changed'), render: (f) => `${when.format(new Date(f.updatedAt))}, ${f.updatedBy}` },
    {
      key: 'actions',
      header: <span className="sr-only">{tx('Actions')}</span>,
      align: 'right',
      render: (f) => (
        <span className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" to={`/admin/invoice-forms/${f.id}`}>{tx('Open')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setDeleting(f)} aria-label={tx('Delete {{name}}', { name: f.name })}>{tx('Delete')}</Button>
        </span>
      ),
    },
  ];

  const branchColumns = [
    { key: 'name', header: tx('Branch'), render: (b) => <span className="flex items-center gap-2">{b.name}{!b.active && <Badge tone="neutral">{tx('closed')}</Badge>}</span> },
    { key: 'city', header: tx('City'), render: (b) => b.city },
    {
      key: 'form',
      header: tx('Prints invoices with'),
      render: (b) => (
        <select
          aria-label={tx('Invoice form for {{name}}', { name: b.name })}
          className={selectClass}
          value={b.formId ?? ''}
          disabled={saving === b.id}
          onChange={(e) => change(b.id, `/admin/invoice-forms/branches/${b.id}`, e.target.value)}
        >
          <option value="">{tx('Default form ({{value}})', { value: defaultForm?.name ?? tx('standard invoice') })}</option>
          {formOptions}
        </select>
      ),
    },
  ];

  return (
    <div className="space-y-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">{tx('Administration')}</p>
          <h1 className="mt-2 text-4xl">{tx('Invoice forms')}</h1>
          <p className="mt-2 max-w-3xl text-primary-600">
            {tx('Design invoice forms from the database fields, then choose which branch prints with which. A branch\'s bookings, and its customers\' online bookings, print with its form.')}
          </p>
        </div>
        <Button to="/admin/invoice-forms/new">{tx('New form')}</Button>
      </header>

      <section aria-labelledby="forms-title" className="space-y-3">
        <h2 id="forms-title" className="text-2xl">{tx('Forms')}</h2>
        {forms.length === 0 ? (
          <Alert tone="info" title={tx('No form yet')} action={<Button size="sm" to="/admin/invoice-forms/new">{tx('New form')}</Button>}>
            {tx('Every invoice prints with the standard layout until a branch, or the default, gets a form.')}
          </Alert>
        ) : (
          <Table columns={formColumns} rows={forms} caption={tx('Invoice forms')} />
        )}
      </section>

      <section aria-labelledby="branches-title" className="space-y-4">
        <div>
          <h2 id="branches-title" className="text-2xl">{tx('Which branch prints which form')}</h2>
          <p className="mt-1 max-w-3xl text-sm text-primary-600">{tx('Changes apply to the next invoice printed or downloaded, including past bookings.')}</p>
        </div>
        <label className="block max-w-md text-sm font-semibold text-primary-900">
          {tx('Default form')}
          <span className="mt-1 block text-xs font-normal text-primary-600">{tx('For branches set to "Default form" and for customers with no branch.')}</span>
          <select
            className={`${selectClass} mt-2`}
            value={defaultForm?.id ?? ''}
            disabled={saving === 'default' || forms.length === 0}
            onChange={(e) => change('default', '/admin/invoice-forms/default', e.target.value)}
          >
            <option value="">{tx('Standard invoice (built in)')}</option>
            {formOptions}
          </select>
        </label>
        <Table columns={branchColumns} rows={branches} caption={tx('Invoice form of each branch')} empty={tx('No branch yet. Open branches on the Branches page.')} />
      </section>

      <ConfirmDialog
        open={Boolean(deleting)}
        danger
        title={tx('Delete {{value}}?', { value: deleting?.name ?? tx('this form') })}
        confirmLabel={tx('Delete form')}
        loading={busyDelete}
        onCancel={() => setDeleting(null)}
        onConfirm={remove}
      >
        {deleting?.branchIds.length || deleting?.isDefault
          ? tx('Branches using it print with the default form from now on (or the standard invoice if it was the default). This cannot be undone.')
          : tx('No branch uses it. This cannot be undone.')}
      </ConfirmDialog>
    </div>
  );
}
