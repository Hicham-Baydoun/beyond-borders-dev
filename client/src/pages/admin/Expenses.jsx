// /admin/expenses: a branch's running costs per month (BRN-05): rent, salaries, utilities, marketing, other.
// Branch administrators see and change their own branch; a super admin chooses the branch. Every change is in the
// audit log. The profit report subtracts these from each branch's gross profit.
import { useCallback, useEffect, useState } from 'react';
import { EXPENSE_CATEGORIES, expenseSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useBranches } from '../../lib/useBranches.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { FormError, FormInput, fieldError } from '../../components/ui/FormField.jsx';
import { Alert, Button, ConfirmDialog, Input, Modal, Select, Table, formatPrice, useToast } from '../../components/ui';
import { tx } from '../../lib/text.js';

const CATEGORY = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.value, c.label]));
const thisMonth = () => new Date().toISOString().slice(0, 7);
const monthLabel = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function ExpenseDialog({ expense, month, branches, isSuper, onClose, onSaved }) {
  const editing = Boolean(expense);
  const form = useApiForm(expenseSchema, {
    branchId: expense?.branch.id ? String(expense.branch.id) : '',
    month: expense?.month ?? month,
    category: expense?.category ?? 'RENT',
    amount: expense?.amount ?? '',
    note: expense?.note ?? '',
  });
  const onSubmit = form.submit(async ({ branchId, ...values }) => {
    const r = editing
      ? await api(`/admin/expenses/${expense.id}`, { method: 'PATCH', body: values })
      : await api('/admin/expenses', { method: 'POST', body: { ...values, ...(isSuper && { branchId }) } });
    onSaved(r);
  });
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={editing ? tx('Edit expense') : tx('Add an expense')} dismissible={!busy}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <FormError form={form} />
        {isSuper && !editing && (
          <Select
            label={tx('Branch')}
            required
            options={[{ value: '', label: tx('Choose a branch') }, ...branches.map((b) => ({ value: String(b.id), label: b.name }))]}
            error={fieldError(form, 'branchId')}
            {...form.register('branchId')}
          />
        )}
        <FormInput form={form} name="month" label={tx('Month')} type="month" required />
        <Select label={tx('Category')} required options={EXPENSE_CATEGORIES} error={fieldError(form, 'category')} {...form.register('category')} />
        <FormInput form={form} name="amount" label={tx('Amount (USD)')} inputMode="decimal" required />
        <FormInput form={form} name="note" label={tx('Note')} hint={tx('Optional, for example the invoice number.')} />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>{tx('Cancel')}</Button>
          <Button type="submit" loading={busy}>{editing ? tx('Save') : tx('Add expense')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Expenses() {
  const toast = useToast();
  const { isSuper, branches } = useBranches();
  const [month, setMonth] = useState(thisMonth());
  const [branchId, setBranchId] = useState('');
  const [state, setState] = useState({ loading: true, error: null, expenses: [] });
  const [dialog, setDialog] = useState(null); // { expense } or { expense: null }
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(() => {
    const params = new URLSearchParams({ from: month, to: month, ...(branchId && { branchId }) });
    api(`/admin/expenses?${params}`)
      .then((r) => setState({ loading: false, error: null, expenses: r.expenses }))
      .catch((err) => setState({ loading: false, error: err.message, expenses: [] }));
  }, [month, branchId]);
  useEffect(load, [load]);

  const remove = async () => {
    try {
      await api(`/admin/expenses/${deleting.id}`, { method: 'DELETE' });
      toast.success(tx('Expense deleted'));
      setDeleting(null);
      load();
    } catch (err) {
      toast.error('Not deleted', err.message);
    }
  };

  const total = state.expenses.reduce((sum, e) => sum + Number(e.amount), 0);
  const columns = [
    ...(isSuper ? [{ key: 'branch', header: tx('Branch'), render: (e) => e.branch.name }] : []),
    { key: 'category', header: tx('Category'), render: (e) => CATEGORY[e.category] },
    { key: 'note', header: tx('Note'), render: (e) => <span className="block max-w-[16rem] truncate">{e.note ?? '—'}</span> },
    { key: 'by', header: tx('Added by'), render: (e) => e.createdBy },
    { key: 'amount', header: tx('Amount'), align: 'right', render: (e) => <span className="tabular-nums">{formatPrice(e.amount)}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">{tx('Actions')}</span>,
      align: 'right',
      render: (e) => (
        <span className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={() => setDialog({ expense: e })}>{tx('Edit')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setDeleting(e)}>{tx('Delete')}</Button>
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">{tx('Administration')}</p>
          <h1 className="mt-2 text-4xl">{tx('Expenses')}</h1>
          <p className="mt-2 max-w-2xl text-primary-600">{tx('Rent, salaries and other running costs of {{value}}, per month. The profit report subtracts them from each branch\'s gross profit.', { value: isSuper ? tx('each branch') : tx('your branch') })}</p>
        </div>
        <Button onClick={() => setDialog({ expense: null })}>{tx('Add expense')}</Button>
      </header>

      <div className="flex flex-wrap items-end gap-4">
        <Input label={tx('Month')} type="month" className="w-48" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        {isSuper && (
          <Select label={tx('Branch')} className="w-56" value={branchId} onChange={(e) => setBranchId(e.target.value)} options={[{ value: '', label: tx('Every branch') }, ...branches.map((b) => ({ value: String(b.id), label: b.name }))]} />
        )}
        <p className="pb-2 text-sm text-primary-600">
          {monthLabel(month)}: <strong className="tabular-nums text-primary-900">{formatPrice(total.toFixed(2))}</strong>
        </p>
      </div>

      {state.error ? (
        <Alert tone="danger" title={tx('We could not load the expenses')}>{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.expenses} caption={tx('Expenses')} empty={state.loading ? tx('Loading…') : tx('No expenses for this month.')} />
      )}

      {dialog && (
        <ExpenseDialog
          expense={dialog.expense}
          month={month}
          branches={branches.filter((b) => b.active)}
          isSuper={isSuper}
          onClose={() => setDialog(null)}
          onSaved={(r) => {
            toast.success(r.message);
            setDialog(null);
            load();
          }}
        />
      )}
      <ConfirmDialog open={Boolean(deleting)} onCancel={() => setDeleting(null)} onConfirm={remove} danger title={tx('Delete this expense?')} confirmLabel={tx('Delete')}>
        {deleting && tx('{{value}}, {{amount}} for {{month}}. The audit log keeps a record of it.', { value: CATEGORY[deleting.category], amount: formatPrice(deleting.amount), month: monthLabel(deleting.month) })}
      </ConfirmDialog>
    </div>
  );
}
