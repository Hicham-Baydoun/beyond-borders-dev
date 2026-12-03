// /admin/branches: the super admin opens, renames, closes and reopens the agency's branches.
// The server enforces every rule (super admin only, no closing while people still work there);
// this page only shows them and explains refusals.
import { useCallback, useEffect, useState } from 'react';
import { branchCreateSchema, branchUpdateSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Badge, Button, ConfirmDialog, Modal, Spinner, Table, useToast } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import { tx } from '../../lib/text.js';

function BranchDialog({ branch, onClose, onSaved }) {
  const editing = Boolean(branch);
  const form = useApiForm(editing ? branchUpdateSchema : branchCreateSchema, {
    name: branch?.name ?? '',
    city: branch?.city ?? '',
  });
  const onSubmit = form.submit(async (values) => {
    const r = editing
      ? await api(`/branches/${branch.id}`, { method: 'PATCH', body: values })
      : await api('/branches', { method: 'POST', body: values });
    onSaved(r);
  });
  return (
    <Modal open onClose={onClose} title={editing ? tx('Edit {{name}}', { name: branch.name }) : tx('Open a branch')} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        {!editing && <p>{tx('After this, add the branch administrator and agents on the Staff page.')}</p>}
        <FormError form={form} />
        <FormInput form={form} name="name" label={tx('Branch name')} hint={tx('For example Beirut - Hamra')} autoComplete="off" required />
        <FormInput form={form} name="city" label={tx('City')} autoComplete="off" required />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={form.formState.isSubmitting}>{tx('Cancel')}</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{editing ? tx('Save changes') : tx('Open branch')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Branches() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, branches: [] });
  const [dialog, setDialog] = useState(null); // null, 'new' or the branch being edited
  const [closing, setClosing] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api('/branches')
      .then((r) => setState({ loading: false, error: null, branches: r.branches }))
      .catch((err) => setState({ loading: false, error: err.message, branches: [] }));
  }, []);
  useEffect(load, [load]);

  const replace = (updated) =>
    setState((s) => ({ ...s, branches: s.branches.map((b) => (b.id === updated.id ? updated : b)) }));

  const close = async () => {
    setBusy(true);
    try {
      const r = await api(`/branches/${closing.id}/deactivate`, { method: 'POST' });
      replace(r.branch);
      toast.success(tx('Branch closed'), r.message);
      setClosing(null);
    } catch (err) {
      toast.error('Branch not closed', err.message);
    } finally {
      setBusy(false);
    }
  };

  const reopen = async (branch) => {
    try {
      const r = await api(`/branches/${branch.id}/reactivate`, { method: 'POST' });
      replace(r.branch);
      toast.success(tx('Branch reopened'), r.message);
    } catch (err) {
      toast.error('Branch not reopened', err.message);
    }
  };

  const columns = [
    {
      key: 'name',
      header: tx('Branch'),
      render: (b) => (
        <span className="block">
          <span className="block font-medium text-primary-900">{b.name}</span>
          <span className="block text-xs text-primary-500">{b.city}</span>
        </span>
      ),
    },
    { key: 'activeStaff', header: tx('Active staff'), align: 'right', render: (b) => b.activeStaff },
    {
      key: 'active',
      header: tx('Status'),
      render: (b) => (b.active ? <Badge tone="success" icon="✓">{tx('Open')}</Badge> : <Badge tone="neutral" icon="–">{tx('Closed')}</Badge>),
    },
    {
      key: 'actions',
      header: tx('Actions'),
      align: 'right',
      render: (b) => (
        <span className="inline-flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setDialog(b)}>{tx('Edit')}</Button>
          {b.active ? (
            <Button size="sm" variant="danger" onClick={() => setClosing(b)}>{tx('Close')}</Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => reopen(b)}>{tx('Reopen')}</Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">{tx('Head office')}</p>
          <h1 className="mt-2 text-4xl">{tx('Branches')}</h1>
          <p className="mt-2 max-w-xl text-primary-600">
            {tx('The agency\'s offices. Every agent and branch administrator works in one branch and sees only its data; super admins see all of them.')}
          </p>
        </div>
        <Button onClick={() => setDialog('new')}>{tx('Open a branch')}</Button>
      </header>

      {state.loading ? (
        <div className="flex justify-center py-12"><Spinner label={tx('Loading branches')} /></div>
      ) : state.error ? (
        <Alert tone="danger" title={tx('We could not load the branches')} action={<Button size="sm" variant="secondary" onClick={load}>{tx('Try again')}</Button>}>
          {state.error}
        </Alert>
      ) : (
        <Table columns={columns} rows={state.branches} caption={tx('Branches')} empty={tx('No branches yet. Open the first one.')} />
      )}

      {dialog && (
        <BranchDialog
          branch={dialog === 'new' ? null : dialog}
          onClose={() => setDialog(null)}
          onSaved={(r) => {
            if (dialog === 'new') setState((s) => ({ ...s, branches: [...s.branches, r.branch] }));
            else replace(r.branch);
            setDialog(null);
            toast.success(dialog === 'new' ? tx('Branch opened') : tx('Changes saved'), r.message);
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(closing)}
        onCancel={() => setClosing(null)}
        onConfirm={close}
        loading={busy}
        danger
        title={tx('Close {{value}}?', { value: closing?.name ?? '' })}
        confirmLabel={tx('Close branch')}
      >
        {tx('Nobody can be added to a closed branch. Its past bookings and payments stay in the reports. A branch with active staff cannot close: move or deactivate them first.')}
      </ConfirmDialog>
    </div>
  );
}
