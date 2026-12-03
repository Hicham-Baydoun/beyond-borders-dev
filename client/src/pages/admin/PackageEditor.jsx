// /admin/catalog/packages/:id: one package's details, departures (FR-CAT-03) and prices (FR-CAT-04, BR-01).
// A price change never touches bookings already made: they keep the price frozen when they were created.
import { useCallback, useEffect, useState } from 'react';
import SeriesForm from './SeriesForm.jsx';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EXTRA_UNITS, PROMOTION_TYPES, bookingCancelSchema, extraSchema, departureSchema, departureUpdateSchema, packageUpdateSchema, promotionSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { formatDay, formatRange } from '../../lib/format.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Badge, Button, Checkbox, ConfirmDialog, Modal, Select, Spinner, Table, Textarea, formatPrice, useToast } from '../../components/ui';
import { FormError, FormInput, fieldError } from '../../components/ui/FormField.jsx';
import { DialogButtons, FormTextarea, StatusBadge } from './Catalog.jsx';
import { mark, tx } from '../../lib/text.js';

const TYPE_LABEL = { SEASONAL_PRICE: mark('Seasonal price'), DISCOUNT: mark('Discount') };

function DetailsForm({ pkg, onSaved }) {
  const form = useApiForm(packageUpdateSchema, {
    title: pkg.title,
    description: pkg.description,
    durationDays: String(pkg.durationDays),
    pricePerPerson: pkg.pricePerPerson,
    includedServices: pkg.includedServices,
    singleSupplement: pkg.singleSupplement ?? '',
    childPercent: pkg.childPercent == null ? '' : String(pkg.childPercent),
    infantPercent: pkg.infantPercent == null ? '' : String(pkg.infantPercent),
  });
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/packages/${pkg.id}`, { method: 'PATCH', body: values });
    onSaved(r.package);
  });
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <FormError form={form} />
      <FormInput form={form} name="title" label={tx('Title')} required />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormInput form={form} name="durationDays" label={tx('Duration (days)')} type="number" min="1" required />
        <FormInput form={form} name="pricePerPerson" label={tx('Normal price per person (USD)')} inputMode="decimal" hint={tx('Bookings already made keep their price.')} required />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <AgeRateField form={form} name="childPercent" label={tx('Child price, ages 2 to 11 (% of adult)')} />
        <AgeRateField form={form} name="infantPercent" label={tx('Infant price, under 2 (% of adult)')} />
      </div>
      <FormInput
        form={form}
        name="singleSupplement"
        label={tx('Single room supplement (USD per room)')}
        inputMode="decimal"
        className="sm:max-w-[50%]"
        hint={tx('Empty: single rooms are not offered. Bookings already made keep their supplement.')}
      />
      <FormTextarea form={form} name="description" label={tx('Description')} required />
      <FormTextarea form={form} name="includedServices" label={tx('Included services')} rows={3} required />
      <div className="flex justify-end">
        <Button type="submit" loading={form.formState.isSubmitting}>{tx('Save details')}</Button>
      </div>
    </form>
  );
}

// ENH-02 (KAN-107): a child or infant rate, as a % of the adult price on the day of booking (after any seasonal
// price or discount). Empty: that age pays the adult price. The hint shows the result at the normal price.
function AgeRateField({ form, name, label }) {
  const percent = form.watch(name);
  const price = form.watch('pricePerPerson');
  const valid = percent !== '' && /^\d+$/.test(String(percent)) && Number(percent) <= 100 && !Number.isNaN(Number(price));
  return (
    <FormInput
      form={form}
      name={name}
      label={label}
      inputMode="numeric"
      hint={valid ? tx('{{value}} at the normal price.', { value: formatPrice(Math.round(Number(price) * Number(percent)) / 100) }) : tx('Empty: the adult price applies.')}
    />
  );
}

// BRN-03: what one traveler costs the agency (flights, hotel, transfers). Shown to staff only. The margin hint
// warns before a departure is published at a loss.
function CostField({ form, price }) {
  const cost = form.watch('costPerPerson');
  const margin = cost !== '' && !Number.isNaN(Number(cost)) ? Number(price) - Number(cost) : null;
  return (
    <FormInput
      form={form}
      name="costPerPerson"
      label={tx('Cost per traveler (USD)')}
      inputMode="decimal"
      hint={margin === null ? tx('Optional. Needed for the profit reports.') : margin < 0 ? tx('Loss of {{value}} per traveler at the normal price.', { value: formatPrice(-margin) }) : tx('Margin of {{margin}} per traveler at the normal price ({{price}}).', { margin: formatPrice(margin), price: formatPrice(price) })}
    />
  );
}

function DepartureDialog({ pkgId, price, departure, onClose, onSaved }) {
  const editing = Boolean(departure);
  const form = useApiForm(editing ? departureUpdateSchema : departureSchema, {
    departureDate: departure?.departureDate ?? '',
    returnDate: departure?.returnDate ?? '',
    totalPlaces: departure ? String(departure.totalPlaces) : '',
    costPerPerson: departure?.costPerPerson ?? '',
  });
  const onSubmit = form.submit(async (values) => {
    const r = editing
      ? await api(`/departures/${departure.id}`, { method: 'PATCH', body: values })
      : await api(`/packages/${pkgId}/departures`, { method: 'POST', body: values });
    onSaved(r.departure);
  });
  return (
    <Modal open onClose={onClose} title={editing ? tx('Edit departure') : tx('Add a departure')} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <FormError form={form} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormInput form={form} name="departureDate" label={tx('Departure date')} type="date" required />
          <FormInput form={form} name="returnDate" label={tx('Return date')} type="date" required />
        </div>
        <FormInput
          form={form}
          name="totalPlaces"
          label={tx('Total places')}
          type="number"
          min="1"
          hint={editing ? tx('{{value}} already held or booked.', { value: departure.totalPlaces - departure.placesLeft }) : undefined}
          required
        />
        <CostField form={form} price={price} />
        <DialogButtons form={form} onCancel={onClose} label={editing ? tx('Save changes') : tx('Add departure')} />
      </form>
    </Modal>
  );
}

function PromotionDialog({ pkgId, onClose, onSaved }) {
  const form = useApiForm(promotionSchema, { name: '', type: 'DISCOUNT', value: '', startDate: '', endDate: '' });
  const type = form.watch('type');
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/packages/${pkgId}/promotions`, { method: 'POST', body: values });
    onSaved(r.promotion);
  });
  return (
    <Modal open onClose={onClose} title={tx('Add a price rule')} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p className="text-sm text-primary-600">
          {tx('A')} <strong>{tx('seasonal price')}</strong> {tx('replaces the normal price for departures inside its dates. A')} <strong>{tx('discount')}</strong> {tx('takes a percentage off for bookings made inside its dates; only the largest active discount applies.')}
        </p>
        <FormError form={form} />
        <FormInput form={form} name="name" label={tx('Name')} placeholder={tx('Summer season, Early Bird')} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label={tx('Type')} required options={PROMOTION_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))} error={fieldError(form, 'type')} {...form.register('type')} />
          <FormInput form={form} name="value" label={type === 'DISCOUNT' ? tx('Discount (%)') : tx('Price per person (USD)')} inputMode="decimal" required />
          <FormInput form={form} name="startDate" label={type === 'DISCOUNT' ? tx('Bookings from') : tx('Departures from')} type="date" required />
          <FormInput form={form} name="endDate" label={type === 'DISCOUNT' ? tx('Bookings until') : tx('Departures until')} type="date" required />
        </div>
        <DialogButtons form={form} onCancel={onClose} label={tx('Add rule')} />
      </form>
    </Modal>
  );
}

// ENH-04 (KAN-109): an optional extra sold with the package.
const UNIT_LABEL = { PERSON: mark('Per traveler'), BOOKING: mark('Per booking') };
function ExtraDialog({ pkgId, onClose, onSaved }) {
  const form = useApiForm(extraSchema, { name: '', price: '', per: 'PERSON', refundable: true });
  const onSubmit = form.submit(async (values) => onSaved((await api(`/packages/${pkgId}/extras`, { method: 'POST', body: values })).extra));
  return (
    <Modal open onClose={onClose} title={tx('Add an extra')} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p className="text-sm text-primary-600">{tx('Customers can add it on the booking form. Bookings keep the price they were given, even if you change or remove it later.')}</p>
        <FormError form={form} />
        <FormInput form={form} name="name" label={tx('Name')} placeholder={tx('Travel insurance, Airport transfer, Visa help')} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormInput form={form} name="price" label={tx('Price (USD)')} inputMode="decimal" required />
          <Select label={tx('Charged')} required options={EXTRA_UNITS.map((u) => ({ value: u, label: UNIT_LABEL[u] }))} error={fieldError(form, 'per')} {...form.register('per')} />
        </div>
        <Checkbox {...form.register('refundable')} label={tx('Refunded in full when the booking is cancelled (leave unticked for insurance)')} error={fieldError(form, 'refundable')} />
        <DialogButtons form={form} onCancel={onClose} label={tx('Add extra')} />
      </form>
    </Modal>
  );
}

// FR-CAT-05: who is affected and what each gets back (100% of what they paid) is shown before anything changes.
function CancelDepartureDialog({ departure, onClose, onDone }) {
  const [preview, setPreview] = useState({ loading: true, error: null, bookings: [] });
  const form = useApiForm(bookingCancelSchema, { reason: '' });
  useEffect(() => {
    api(`/departures/${departure.id}/cancel-preview`)
      .then((r) => setPreview({ loading: false, error: null, bookings: r.bookings }))
      .catch((err) => setPreview({ loading: false, error: err.message, bookings: [] }));
  }, [departure.id]);
  const onSubmit = form.submit(async ({ reason }) => onDone(await api(`/departures/${departure.id}/cancel`, { method: 'POST', body: { reason } })));
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={tx('Cancel the departure of {{departureDate}}?', { departureDate: formatRange(departure.departureDate, departure.returnDate) })} dismissible={!busy}>
      {preview.loading && <div className="flex justify-center py-6"><Spinner label={tx('Finding the bookings')} /></div>}
      {preview.error && <Alert tone="danger" title={preview.error} />}
      {!preview.loading && !preview.error && (
        <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
          {preview.bookings.length === 0 ? (
            <p>{tx('This departure has no bookings. It disappears from search and from the trip page.')}</p>
          ) : (
            <>
              <p>
                {tx('{{length}} {{value}} cancelled with a full refund, paid back the way they paid, and every customer is emailed. This cannot be undone.', { length: preview.bookings.length, value: preview.bookings.length === 1 ? tx('booking is') : tx('bookings are') })}
              </p>
              <ul className="max-h-48 divide-y divide-primary-900/10 overflow-y-auto border border-primary-900/10 text-sm">
                {preview.bookings.map((b) => (
                  <li key={b.reference} className="flex justify-between gap-3 px-3 py-2">
                    <span><span className="font-mono font-semibold">{b.reference}</span> · {b.customer} · {b.travelers} {b.travelers === 1 ? 'traveler' : 'travelers'}</span>
                    <span className="tabular-nums">{Number(b.refundAmount) > 0 ? `refund ${formatPrice(b.refundAmount)}` : 'unpaid'}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <FormError form={form} />
          <Textarea label={tx('Reason (sent to the customers)')} rows={2} required placeholder={tx('For example: the hotel closed')} error={fieldError(form, 'reason')} {...form.register('reason')} />
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose} disabled={busy}>{tx('Keep the departure')}</Button>
            <Button type="submit" variant="danger" loading={busy}>{tx('Cancel departure')}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export default function PackageEditor() {
  const { id } = useParams();
  return <PackageEditorForId key={id} id={id} />;
}

function PackageEditorForId({ id }) {
  const navigate = useNavigate();
  const [copying, setCopying] = useState(false);
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, pkg: null });
  const [dialog, setDialog] = useState(null); // { kind: 'departure' | 'promotion', item }
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(() => {
    api(`/admin/packages/${id}`)
      .then((r) => setState({ loading: false, error: null, pkg: r.package }))
      .catch((err) => setState({ loading: false, error: err.message, pkg: null }));
  }, [id]);
  useEffect(load, [load]);

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label={tx('Loading the package')} /></div>;
  if (state.error) return <Alert tone="danger" title={tx('We could not load this package')}>{state.error}</Alert>;
  const pkg = state.pkg;

  const deletePromotion = async () => {
    try {
      await api(`/promotions/${deleting.id}`, { method: 'DELETE' });
      toast.success(tx('Price rule deleted'), tx('Bookings already made keep their price.'));
      setDeleting(null);
      load();
    } catch (err) {
      toast.error('Not deleted', err.message);
    }
  };

  const departureColumns = [
    { key: 'dates', header: tx('Dates'), render: (d) => <span className="font-medium text-primary-900">{formatRange(d.departureDate, d.returnDate)}</span> },
    { key: 'totalPlaces', header: tx('Places'), align: 'right', render: (d) => d.totalPlaces },
    { key: 'placesLeft', header: tx('Left'), align: 'right', render: (d) => (d.placesLeft === 0 ? <Badge tone="neutral">{tx('Full')}</Badge> : d.placesLeft) },
    { key: 'cost', header: tx('Cost / traveler'), align: 'right', render: (d) => (d.costPerPerson === null ? <Badge tone="warning" icon="!">{tx('Cost missing')}</Badge> : formatPrice(d.costPerPerson)) },
    { key: 'status', header: tx('Status'), render: (d) => <Badge tone={d.status === 'OPEN' ? 'success' : 'neutral'}>{d.status === 'OPEN' ? tx('Open') : d.status.toLowerCase()}</Badge> },
    {
      key: 'actions',
      header: tx('Actions'),
      align: 'right',
      render: (d) =>
        d.status === 'OPEN' ? (
          <span className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'departure', item: d })}>{tx('Edit')}</Button>
            <Button size="sm" variant="ghost" to={`/agent/departures/${d.id}/rooming-list`}>{tx('Rooming list')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'cancel', item: d })}>{tx('Cancel')}</Button>
          </span>
        ) : null,
    },
  ];

  const promotionColumns = [
    { key: 'name', header: tx('Rule'), render: (p) => <span className="font-medium text-primary-900">{p.name}</span> },
    { key: 'type', header: tx('Type'), render: (p) => TYPE_LABEL[p.type] },
    { key: 'value', header: tx('Value'), align: 'right', render: (p) => (p.type === 'DISCOUNT' ? tx('{{value}}% off', { value: Number(p.value) }) : formatPrice(p.value)) },
    { key: 'dates', header: tx('Dates'), render: (p) => `${formatDay(p.startDate)} to ${formatDay(p.endDate)}` },
    {
      key: 'actions',
      header: tx('Actions'),
      align: 'right',
      render: (p) => <Button size="sm" variant="danger" onClick={() => setDeleting(p)}>{tx('Delete')}</Button>,
    },
  ];

  // ENH-04: "Remove" makes the extra inactive; bookings already made keep it.
  const setExtraActive = async (e, active) => {
    try {
      await api(`/extras/${e.id}`, { method: 'PATCH', body: { active } });
      toast.success(active ? tx('Extra offered again') : tx('Extra removed'), active ? undefined : tx('Bookings already made keep it.'));
      load();
    } catch (err) {
      toast.error('Not saved', err.message);
    }
  };
  const extraColumns = [
    { key: 'name', header: tx('Extra'), render: (e) => <span className="font-medium text-primary-900">{e.name}</span> },
    { key: 'price', header: tx('Price'), align: 'right', render: (e) => `${formatPrice(e.price)} ${e.per === 'PERSON' ? tx('per traveler') : tx('per booking')}` },
    { key: 'refundable', header: tx('On cancellation'), render: (e) => (e.refundable ? tx('Refunded') : tx('Not refunded')) },
    { key: 'active', header: tx('Status'), render: (e) => <Badge tone={e.active ? 'success' : 'neutral'}>{e.active ? tx('Offered') : tx('Removed')}</Badge> },
    {
      key: 'actions',
      header: tx('Actions'),
      align: 'right',
      render: (e) => (
        <Button size="sm" variant={e.active ? 'ghost' : 'secondary'} onClick={() => setExtraActive(e, !e.active)}>
          {e.active ? tx('Remove') : tx('Offer again')}
        </Button>
      ),
    },
  ];

  const archived = pkg.status !== 'ACTIVE';
  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <Link to="/admin/catalog" className="text-sm font-semibold text-primary-700 hover:text-primary-900">{tx('← Catalog')}</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-4xl">{pkg.title}</h1>
          <StatusBadge status={pkg.status} />
          <Button size="sm" variant="secondary" disabled={copying} onClick={async () => {
            setCopying(true);
            try {
              const result = await api('/packages/' + pkg.id + '/duplicate', { method: 'POST' });
              navigate('/admin/catalog/packages/' + result.package.id);
              toast.success(tx('Archived copy created'));
            } catch (err) { toast.error('Could not duplicate the package', err.message); }
            finally { setCopying(false); }
          }}>{tx('Duplicate package')}</Button>
        </div>
        <p className="text-primary-600">
          {pkg.destination.name}, {pkg.destination.country} ·{' '}
          <Link to={`/packages/${pkg.id}`} className="font-semibold underline-offset-4 hover:underline">{tx('See the public page')}</Link>
        </p>
        {archived && <Alert tone="info" title={tx('This package is archived')}>{tx('Restore it on the Catalog page to add departures or prices.')}</Alert>}
      </header>

      <section aria-labelledby="departures-title" className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <h2 id="departures-title" className="text-2xl">{tx('Departures')}</h2>
          <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'series' })} disabled={archived}>{tx('Add series')}</Button>
          <Button size="sm" onClick={() => setDialog({ kind: 'departure', item: null })} disabled={archived}>{tx('Add departure')}</Button>
        </div>
        <Table columns={departureColumns} rows={pkg.departures} caption={tx('Departures')} empty={tx('No departures yet. Add the first date.')} />
      </section>

      <section aria-labelledby="prices-title" className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <h2 id="prices-title" className="text-2xl">{tx('Seasonal prices and discounts')}</h2>
          <Button size="sm" onClick={() => setDialog({ kind: 'promotion' })} disabled={archived}>{tx('Add price rule')}</Button>
        </div>
        <Table columns={promotionColumns} rows={pkg.promotions} caption={tx('Price rules')} empty={tx('No price rules. Every departure costs {{pricePerPerson}} per person.', { pricePerPerson: formatPrice(pkg.pricePerPerson) })} />
      </section>

      <section aria-labelledby="extras-title" className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <h2 id="extras-title" className="text-2xl">{tx('Optional extras')}</h2>
          <Button size="sm" onClick={() => setDialog({ kind: 'extra' })} disabled={archived}>{tx('Add extra')}</Button>
        </div>
        <Table columns={extraColumns} rows={pkg.extras ?? []} caption={tx('Extras')} empty={tx('No extras. Add travel insurance, an airport transfer or visa help.')} />
      </section>

      <section aria-labelledby="details-title" className="space-y-4">
        <h2 id="details-title" className="text-2xl">{tx('Details')}</h2>
        <div className="border border-primary-900/10 bg-surface p-6">
          <DetailsForm
            key={pkg.pricePerPerson + pkg.title}
            pkg={pkg}
            onSaved={() => {
              toast.success(tx('Details saved'));
              load();
            }}
          />
        </div>
      </section>

      {dialog?.kind === 'series' && <SeriesForm id={pkg.id} onClose={() => setDialog(null)} onSaved={r => {
        toast.success(r.created + tx(' departures created'), r.skipped.length + tx(' existing dates skipped.'));
        setDialog(null);
        load();
      }} />}
      {dialog?.kind === 'departure' && (
        <DepartureDialog
          pkgId={pkg.id}
          price={pkg.pricePerPerson}
          departure={dialog.item}
          onClose={() => setDialog(null)}
          onSaved={() => {
            toast.success(dialog.item ? tx('Departure saved') : tx('Departure added'));
            setDialog(null);
            load();
          }}
        />
      )}
      {dialog?.kind === 'cancel' && (
        <CancelDepartureDialog
          departure={dialog.item}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            toast.success(tx('Departure cancelled'), r.message);
            setDialog(null);
            load();
          }}
        />
      )}
      {dialog?.kind === 'extra' && (
        <ExtraDialog
          pkgId={pkg.id}
          onClose={() => setDialog(null)}
          onSaved={() => {
            toast.success(tx('Extra added'));
            setDialog(null);
            load();
          }}
        />
      )}
      {dialog?.kind === 'promotion' && (
        <PromotionDialog
          pkgId={pkg.id}
          onClose={() => setDialog(null)}
          onSaved={() => {
            toast.success(tx('Price rule added'));
            setDialog(null);
            load();
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        onCancel={() => setDeleting(null)}
        onConfirm={deletePromotion}
        danger
        title={tx('Delete {{value}}?', { value: deleting?.name ?? '' })}
        confirmLabel={tx('Delete')}
      >
        {tx('New bookings will no longer get this price. Bookings already made keep the price they were given.')}
      </ConfirmDialog>
    </div>
  );
}
