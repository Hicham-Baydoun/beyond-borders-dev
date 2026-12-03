// /admin/promo-codes (ENH-05, KAN-110): codes for campaigns and partners. Create, deactivate, see uses and revenue.
// Codes are never edited (bookings refer to them): to change one, deactivate it and create a new one.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PROMO_KINDS, promoCodeSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { formatDay } from '../../lib/format.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Badge, Button, Checkbox, EmptyState, Modal, Select, Spinner, Table, formatPrice, useToast } from '../../components/ui';
import { FormError, FormInput, fieldError } from '../../components/ui/FormField.jsx';
import { DialogButtons } from './Catalog.jsx';
import { mark, tx } from '../../lib/text.js';

const KIND_LABEL = { PERCENT: mark('Percentage off'), AMOUNT: mark('Fixed amount off') };
const discountText = (c) => (c.kind === 'PERCENT' ? tx('{{value}}% off', { value: Number(c.value) }) : `${formatPrice(c.value)} off`);

function NewCodeDialog({ packages, onClose, onSaved }) {
  const form = useApiForm(promoCodeSchema, {
    code: '',
    kind: 'PERCENT',
    value: '',
    validFrom: '',
    validTo: '',
    maxUses: '',
    maxPerCustomer: '',
    packageIds: [],
  });
  const kind = form.watch('kind');
  const chosen = form.watch('packageIds') ?? [];
  const togglePackage = (id) =>
    form.setValue('packageIds', chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id], {
      shouldValidate: form.formState.isSubmitted,
    });
  // The error of the package list itself, or of one ticked package ("packageIds.3"), shown under the list (UI-07).
  const listErrors = form.formState.errors.packageIds;
  const packagesError =
    fieldError(form, 'packageIds') ?? (Array.isArray(listErrors) ? listErrors.find(Boolean)?.message : undefined);
  const onSubmit = form.submit(async (values) =>
    onSaved((await api('/promo-codes', { method: 'POST', body: values })).promoCode),
  );
  return (
    <Modal open onClose={onClose} title={tx('New promo code')} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p className="text-sm text-primary-600">
          {tx('Only one discount applies to a booking: the code replaces the trip\'s automatic discount when it saves more. It comes off the trip price, not the extras.')}
        </p>
        <FormError form={form} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormInput form={form} name="code" label={tx('Code')} placeholder="SUMMER10" autoComplete="off" required />
          <Select
            label={tx('Discount')}
            required
            options={PROMO_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
            error={fieldError(form, 'kind')}
            {...form.register('kind')}
          />
          <FormInput
            form={form}
            name="value"
            label={kind === 'PERCENT' ? tx('Percentage') : tx('Amount (USD)')}
            inputMode="decimal"
            required
          />
          <div />
          <FormInput form={form} name="validFrom" label={tx('First day')} type="date" required />
          <FormInput form={form} name="validTo" label={tx('Last day')} type="date" required />
          <FormInput form={form} name="maxUses" label={tx('Uses in total')} inputMode="numeric" hint={tx('Empty: no limit.')} />
          <FormInput
            form={form}
            name="maxPerCustomer"
            label={tx('Uses per customer')}
            inputMode="numeric"
            hint={tx('Empty: no limit.')}
          />
        </div>
        <fieldset className="space-y-2" aria-describedby={`packages-hint${packagesError ? ' packages-error' : ''}`}>
          <legend className="text-sm font-medium text-primary-900">{tx('Packages')}</legend>
          <p id="packages-hint" className="text-xs text-primary-500">
            {tx('None ticked: the code works on every package.')}
          </p>
          <div
            className={`max-h-48 overflow-y-auto border px-3 ${packagesError ? 'border-danger-600' : 'border-primary-900/10'}`}
          >
            {packages.map((p) => (
              // With an error, each box is marked invalid and points to the message (CodeRabbit, #69).
              <Checkbox
                key={p.id}
                checked={chosen.includes(p.id)}
                onChange={() => togglePackage(p.id)}
                label={p.title}
                aria-invalid={packagesError ? true : undefined}
                aria-describedby={packagesError ? 'packages-error' : undefined}
              />
            ))}
          </div>
          {packagesError && (
            <p id="packages-error" className="flex items-start gap-1 text-xs font-medium text-danger-700">
              <span aria-hidden="true">⚠</span>
              {packagesError}
            </p>
          )}
        </fieldset>
        <DialogButtons form={form} onCancel={onClose} label={tx('Create code')} />
      </form>
    </Modal>
  );
}

export default function PromoCodes() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, codes: [], packages: [] });
  const [adding, setAdding] = useState(false);

  const [attempt, setAttempt] = useState(0);
  const load = () => setAttempt((n) => n + 1);

  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.all([api('/promo-codes'), api('/admin/packages?status=ACTIVE')])
      .then(([c, p]) => {
        if (live) setState({ loading: false, error: null, codes: c?.promoCodes ?? [], packages: p?.packages ?? [] });
      })
      .catch((err) => live && setState((s) => ({ ...s, loading: false, error: err.message })));
    return () => {
      live = false;
    };
  }, [attempt]);

  const setActive = async (c, active) => {
    try {
      await api(`/promo-codes/${c.id}`, { method: 'PATCH', body: { active } });
      toast.success(
        active ? tx('{{code}} works again', { code: c.code }) : `${c.code} deactivated`,
        active ? undefined : tx('Bookings already made keep their discount.'),
      );
      load();
    } catch (err) {
      toast.error('Not saved', err.message);
    }
  };

  if (state.loading)
    return (
      <div className="flex justify-center py-16">
        <Spinner label={tx('Loading the promo codes')} />
      </div>
    );
  if (state.error)
    return (
      <Alert
        tone="danger"
        title={tx('We could not load the promo codes')}
        action={
          <Button size="sm" variant="secondary" onClick={load}>
            {tx('Try again')}
          </Button>
        }
      >
        {state.error}
      </Alert>
    );

  const packageTitle = new Map(state.packages.map((p) => [p.id, p.title]));
  const columns = [
    {
      key: 'code',
      header: tx('Code'),
      render: (c) => <span className="font-mono font-semibold text-primary-900">{c.code}</span>,
    },
    { key: 'discount', header: tx('Discount'), render: discountText },
    { key: 'dates', header: tx('Valid'), render: (c) => `${formatDay(c.validFrom)} to ${formatDay(c.validTo)}` },
    {
      key: 'packages',
      header: tx('Packages'),
      render: (c) =>
        c.packageIds.length ? c.packageIds.map((id) => packageTitle.get(id) ?? `#${id}`).join(', ') : tx('All'),
    },
    { key: 'uses', header: tx('Uses'), align: 'right', render: (c) => `${c.uses}${c.maxUses ? ` of ${c.maxUses}` : ''}` },
    {
      key: 'revenue',
      header: tx('Revenue'),
      align: 'right',
      render: (c) => (
        <Link
          className="tabular-nums underline-offset-4 hover:underline"
          to={`/admin/reports?promoCodeId=${c.id}`}
          title={tx('See the sales report for this code')}
        >
          {formatPrice(c.revenue)}
        </Link>
      ),
    },
    {
      key: 'status',
      header: tx('Status'),
      render: (c) => <Badge tone={c.active ? 'success' : 'neutral'}>{c.active ? tx('Active') : tx('Deactivated')}</Badge>,
    },
    {
      key: 'actions',
      header: tx('Actions'),
      align: 'right',
      render: (c) => (
        <Button size="sm" variant={c.active ? 'ghost' : 'secondary'} onClick={() => setActive(c, !c.active)}>
          {c.active ? tx('Deactivate') : tx('Activate')}
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">{tx('Administration')}</p>
          <h1 className="mt-2 text-4xl">{tx('Promo codes')}</h1>
        </div>
        <Button onClick={() => setAdding(true)}>{tx('New code')}</Button>
      </header>
      <p className="text-sm text-primary-600">
        {tx('A use is a paid booking, or one whose places are still held. A hold that runs out, or a booking cancelled before payment, gives its use back.')}
      </p>
      {state.codes.length ? (
        <Table columns={columns} rows={state.codes} caption={tx('Promo codes')} />
      ) : (
        <EmptyState title={tx('No promo codes yet')}>
          {tx('Promo codes and their usage will appear here. Select New code to create one for a campaign or partner.')}
        </EmptyState>
      )}
      {adding && (
        <NewCodeDialog
          packages={state.packages}
          onClose={() => setAdding(false)}
          onSaved={(c) => {
            toast.success(`${c.code} created`);
            setAdding(false);
            load();
          }}
        />
      )}
    </div>
  );
}
