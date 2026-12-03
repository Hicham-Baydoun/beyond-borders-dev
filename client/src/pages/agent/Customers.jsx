// /agent/customers: find a customer by name, email or phone (FR-CUS-02) and add walk-in or phone customers
// (FR-CUS-01). The search box is focused on arrival, so an agent on the phone can type straight away.
// Branch staff see their own branch's customers only; head office (super admins) sees everyone, with the branch.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { customerCreateSchema, customerUpdateSchema } from '@bb/shared';
import { TagBadges } from './StaffNotes.jsx';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { useAuth } from '../../lib/auth.jsx';
import { useBranches } from '../../lib/useBranches.js';
import { FormError, FormInput, fieldError } from '../../components/ui/FormField.jsx';
import { Alert, Badge, Button, Input, Modal, Select, Table, useToast } from '../../components/ui';

// Add or edit a customer. customer: the record to edit, or null to add one (prefill: what the agent searched for).
export function CustomerDialog({ customer, prefill = {}, onClose, onSaved }) {
  const editing = Boolean(customer);
  // A new customer joins the agent's branch; head office chooses one, or none (head office only).
  const { isSuper, branches } = useBranches();
  const form = useApiForm(editing ? customerUpdateSchema : customerCreateSchema, {
    fullName: customer?.fullName ?? prefill.fullName ?? '',
    email: customer?.email ?? prefill.email ?? '',
    phone: customer?.phone ?? prefill.phone ?? '',
    ...(!editing && { branchId: '' }),
  });
  const [existingId, setExistingId] = useState(null);

  const onSubmit = form.submit(async (values) => {
    setExistingId(null);
    try {
      const r = editing
        ? await api(`/customers/${customer.id}`, { method: 'PATCH', body: values })
        : await api('/customers', { method: 'POST', body: values });
      onSaved(r);
    } catch (err) {
      if (err.details?.customerId) setExistingId(err.details.customerId);
      throw err;
    }
  });
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={editing ? `Edit ${customer.fullName}` : 'New customer'} dismissible={!busy}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        {!editing && <p>The customer gets an email with a link to choose a password, so they can see their bookings online. The link is valid for 72 hours.</p>}
        <FormError form={form} />
        {existingId && (
          <Alert tone="info" title="This customer is already registered" action={<Button size="sm" variant="secondary" to={`/agent/customers/${existingId}`}>Open their record</Button>} />
        )}
        <FormInput form={form} name="fullName" label="Full name" autoComplete="off" required />
        <FormInput form={form} name="email" label="Email" type="email" autoComplete="off" required />
        <FormInput form={form} name="phone" label="Phone" type="tel" autoComplete="off" hint="For example +961 70 123 456" required />
        {!editing && isSuper && (
          <Select
            label="Branch"
            hint="Its team will see this customer. Leave it empty to keep them for head office only."
            placeholder="Head office only"
            options={branches.filter((b) => b.active).map((b) => ({ value: String(b.id), label: b.name }))}
            error={fieldError(form, 'branchId')}
            {...form.register('branchId')}
          />
        )}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" loading={busy}>{editing ? 'Save changes' : 'Add customer'}</Button>
        </div>
      </form>
    </Modal>
  );
}

// What the agent typed, as a starting point for the new-customer form.
function prefillFrom(term) {
  if (term.includes('@')) return { email: term };
  if (/^[+\d\s()-]{6,}$/.test(term)) return { phone: term };
  return { fullName: term };
}

// Debounced search (300 ms), shared with the new-booking page.
export function useCustomerSearch(term, tagId = '') {
  const [state, setState] = useState({ loading: true, error: null, customers: [] });
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    const t = setTimeout(() => {
      api(`/customers?search=${encodeURIComponent(term.trim())}${tagId ? '&tagId=' + tagId : ''}`)
        .then((r) => live && setState({ loading: false, error: null, customers: r.customers }))
        .catch((err) => live && setState({ loading: false, error: err.message, customers: [] }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term, tagId]);
  return state;
}

export default function Customers() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const isSuper = user.role === 'SUPER_ADMIN';
  const [term, setTerm] = useState('');
  const [adding, setAdding] = useState(false);
  const [tagId, setTagId] = useState('');
  const [tags, setTags] = useState([]);
  useEffect(() => { api('/customer-tags').then(r => setTags(r.tags)).catch(err => toast.error('Could not load tags', err.message)); }, [toast]);
  const { loading, error, customers } = useCustomerSearch(term, tagId);

  const columns = [
    { key: 'name', header: 'Name', render: (c) => <Link className="font-medium text-primary-900 underline-offset-2 hover:underline" to={`/agent/customers/${c.id}`}>{c.fullName}</Link> },
    { key: 'tags', header: 'Tags', render: c => <TagBadges tags={c.tags} /> },
    ...(isSuper ? [{ key: 'branch', header: 'Branch', render: (c) => c.branch?.name ?? 'Head office only' }] : []),
    { key: 'email', header: 'Email', render: (c) => c.email },
    { key: 'phone', header: 'Phone', render: (c) => <span className="tabular-nums">{c.phone}</span> },
    { key: 'online', header: 'Online account', render: (c) => (c.hasPassword ? <Badge tone="success" icon="✓">Active</Badge> : <Badge tone="neutral" icon="–">No password yet</Badge>) },
    { key: 'bookings', header: 'Bookings', align: 'right', render: (c) => c.bookings },
    // NFR-USA-02 (KAN-76): a phone booking starts straight from the search result.
    {
      key: 'book',
      header: <span className="sr-only">New booking</span>,
      align: 'right',
      render: (c) => c.status !== 'DEACTIVATED' && <Button size="sm" variant="secondary" to={`/agent/bookings/new?customer=${c.id}`} aria-label={`New booking for ${c.fullName}`}>New booking</Button>,
    },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">Front desk</p>
          <h1 className="mt-2 text-4xl">Customers</h1>
          <p className="mt-2 max-w-2xl text-primary-600">
            {isSuper
              ? 'Every branch’s customers. A customer with no branch is seen by head office only.'
              : `The customers of ${user.branchName}. A customer of another branch is moved to yours by head office.`}
          </p>
        </div>
        <Button onClick={() => setAdding(true)}>New customer</Button>
      </header>

      <form role="search" onSubmit={(e) => e.preventDefault()} className="grid max-w-3xl gap-4 sm:grid-cols-[2fr_1fr]">
        <Input label="Search" type="search" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Name, email or phone" hint="Part of a name works, and the phone with or without +961 and spaces." />
        <Select label="Filter by tag" value={tagId} onChange={(e) => setTagId(e.target.value)} placeholder="All tags" options={tags.map((t) => ({ value: String(t.id), label: t.name }))} />
      </form>

      {error && <Alert tone="danger" title="We could not search customers">{error}</Alert>}
      {!error && !loading && term.trim() && customers.length === 0 ? (
        <Alert tone="info" title="No customer found." action={<Button size="sm" onClick={() => setAdding(true)}>New customer</Button>}>
          Check the spelling, or add them as a new customer.
        </Alert>
      ) : (
        <Table columns={columns} rows={customers} caption={term.trim() ? 'Search results' : 'Newest customers'} empty={loading ? 'Searching…' : 'No customers yet.'} />
      )}

      {adding && (
        <CustomerDialog
          prefill={prefillFrom(term.trim())}
          onClose={() => setAdding(false)}
          onSaved={(r) => {
            setAdding(false);
            toast.success('Customer added', r.message);
            navigate(`/agent/customers/${r.customer.id}`);
          }}
        />
      )}
    </div>
  );
}
