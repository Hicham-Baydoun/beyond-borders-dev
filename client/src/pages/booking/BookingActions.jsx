// Pieces shared by the customer's booking page and the agent's booking page:
// the payments table, the cancel dialog (FR-BKG-06) and the traveler-change dialog (FR-BKG-05).
// The server checks every rule again; these only show what it will allow.
import { useEffect, useState } from 'react';
import { DOCUMENT_TYPES, bookingCancelSchema, travelerChangeSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { fieldError, FormError } from '../../components/ui/FormField.jsx';
import { Alert, Badge, Button, Modal, Select, Spinner, Table, Textarea, formatPrice, useToast } from '../../components/ui';
import { TravelerFields } from './Book.jsx';
import { mark, tx } from '../../lib/text.js';

const METHOD = { CARD: mark('Card'), CASH: mark('Cash'), BANK_TRANSFER: mark('Bank transfer') };
export const methodLabel = (m) => tx(METHOD[m] ?? m);

// A card shows only its brand and last 4 digits ("Visa •••• 4242"); cash and transfers show their receipt number.
export const paymentDetail = (p) => (p.card ? `${p.card.brand ?? tx('Card')} •••• ${p.card.last4}` : (p.receiptNo ?? p.transactionId ?? '—'));

const dateTime = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// Payments and refunds of one booking, oldest first. Staff also see who recorded each one.
export function PaymentsTable({ payments, staff = false }) {
  const columns = [
    { key: 'type', header: tx('What'), render: (p) => (p.type === 'REFUND' ? tx('Refund') : tx('Payment')) },
    { key: 'method', header: tx('Method'), render: (p) => methodLabel(p.method) },
    { key: 'paidOn', header: tx('Date'), render: (p) => dateTime(p.paidOn) },
    {
      key: 'ref',
      header: tx('Transaction or receipt'),
      render: (p) => <span className="font-mono text-xs">{paymentDetail(p)}</span>,
    },
    {
      key: 'status',
      header: tx('Status'),
      render: (p) =>
        p.type === 'REFUND' ? (
          <Badge tone={p.refundStatus === 'COMPLETED' ? 'success' : 'warning'} icon={p.refundStatus === 'COMPLETED' ? '✓' : '◷'}>
            {p.refundStatus === 'COMPLETED' ? tx('Paid back') : tx('Pending')}
          </Badge>
        ) : (
          <Badge tone="success" icon="✓">{tx('Received')}</Badge>
        ),
    },
    ...(staff ? [{ key: 'by', header: tx('Recorded by'), render: (p) => p.recordedBy ?? (p.method === 'CARD' ? tx('Payment provider') : '—') }] : []),
    {
      key: 'amount',
      header: tx('Amount'),
      align: 'right',
      render: (p) => <span className="tabular-nums">{p.type === 'REFUND' ? '−' : ''}{formatPrice(p.amount)}</span>,
    },
  ];
  return <Table columns={columns} rows={payments} caption={tx('Payments and refunds')} empty={tx('No payment yet.')} />;
}

// FR-BKG-06: the refund is shown before anything changes; only "Cancel booking" cancels.
export function CancelBookingDialog({ booking, onClose, onDone }) {
  const [quote, setQuote] = useState({ loading: true, error: null, value: null });
  const form = useApiForm(bookingCancelSchema, { reason: '' });

  useEffect(() => {
    api(`/bookings/${booking.reference}/refund-quote`)
      .then((r) => setQuote({ loading: false, error: null, value: r.quote }))
      .catch((err) => setQuote({ loading: false, error: err.message, value: null }));
  }, [booking.reference]);

  const onSubmit = form.submit(async ({ reason }) => {
    const r = await api(`/bookings/${booking.reference}/cancel`, { method: 'POST', body: { reason } });
    onDone(r);
  });

  const q = quote.value;
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={tx('Cancel booking {{reference}}?', { reference: booking.reference })} dismissible={!busy}>
      {quote.loading && <div className="flex justify-center py-6"><Spinner label={tx('Working out the refund')} /></div>}
      {quote.error && <Alert tone="danger" title={quote.error} />}
      {q && (
        <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
          {Number(q.refundAmount) > 0 ? (
            <Alert tone="info" title={tx('Refund: {{refundAmount}}', { refundAmount: formatPrice(q.refundAmount) })}>
              {tx('{{value}} It is paid back the same way the booking was paid.', { value: q.extrasRefund !== undefined
                ? tx('{{percent}}% of the trip ({{tripRefund}}) because departure is {{daysBefore}} days away, plus {{extrasRefund}} of refundable extras. Non-refundable extras such as insurance are kept.', { percent: q.percent, tripRefund: formatPrice(q.tripRefund), daysBefore: q.daysBefore, extrasRefund: formatPrice(q.extrasRefund) })
                : tx('{{percent}}% of the {{amountPaid}} paid, because departure is {{daysBefore}} days away.', { percent: q.percent, amountPaid: formatPrice(q.amountPaid), daysBefore: q.daysBefore }) })}
            </Alert>
          ) : (
            <Alert tone="warning" title={tx('No refund')}>
              {Number(q.amountPaid) > 0
                ? tx('Departure is {{daysBefore}} days away, so the cancellation policy gives no refund.', { daysBefore: q.daysBefore })
                : tx('Nothing has been paid on this booking, so there is nothing to refund.')}
            </Alert>
          )}
          <p>{tx('The places are released at once. This cannot be undone.')}</p>
          <FormError form={form} />
          <Textarea label={tx('Reason')} rows={2} required placeholder={tx('For example: change of plans')} error={fieldError(form, 'reason')} {...form.register('reason')} />
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose} disabled={busy}>{tx('Keep the booking')}</Button>
            <Button type="submit" variant="danger" loading={busy}>{tx('Cancel booking')}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// FR-BKG-05: same travelers, corrected details. Customers only ever see the last 3 passport characters, so they
// type the passport number again; staff start from the full number.
export function EditTravelersDialog({ booking, staff = false, onClose, onDone }) {
  const form = useApiForm(travelerChangeSchema, {
    travelers: booking.travelers.map((t) => ({
      id: t.id,
      fullName: t.fullName,
      dateOfBirth: t.dateOfBirth,
      passportNo: t.passportMasked ? '' : t.passportNo,
      passportExpiry: t.passportExpiry,
    })),
  });
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/bookings/${booking.reference}/travelers`, { method: 'PATCH', body: values });
    onDone(r);
  });
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={tx('Change traveler details')} dismissible={!busy}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>
          {tx('You can correct names, dates of birth and passports until 7 days before departure. The number of travelers stays the same{{value}}.', { value: staff ? '' : tx('; to change it, cancel and book again') })}
        </p>
        <FormError form={form} />
        {booking.travelers.map((t, i) => (
          <TravelerFields key={t.id} form={form} index={i} passportHint={t.passportMasked ? tx('Type the full number again (it ends in {{value}}).', { value: t.passportNo.slice(-3) }) : undefined} />
        ))}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>{tx('Cancel')}</Button>
          <Button type="submit" loading={busy}>{tx('Save travelers')}</Button>
        </div>
      </form>
    </Modal>
  );
}

// FR-DOC-02: invoice, itinerary and the supplier documents, as downloads through the protected API routes.
// staff: also the upload form (FR-DOC-01). onUploaded: reloads the booking.
export function DocumentsSection({ booking, staff = false, onUploaded }) {
  const docs = booking.documents ?? [];
  return (
    <section className="space-y-3" aria-labelledby="documents-title">
      <h2 id="documents-title" className="text-2xl">{tx('Documents')}</h2>
      {booking.documentsReady ? (
        <ul className="divide-y divide-primary-900/10 border border-primary-900/10 bg-surface">
          <DocumentLink href={`/api/v1/documents/invoice/${booking.reference}`} label={`Invoice_${booking.reference}.pdf`} type="Invoice" />
          <DocumentLink href={`/api/v1/documents/itinerary/${booking.reference}`} label={`Itinerary_${booking.reference}.pdf`} type="Itinerary" />
          {docs.map((d) => (
            <DocumentLink key={d.id} href={d.url} label={d.originalName} type={d.typeLabel} meta={staff ? tx('Added by {{value}}', { value: d.uploadedBy ?? tx('staff') }) : null} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-primary-600">
          {staff ? tx('The invoice and itinerary are created when the booking is confirmed.') : tx('Your documents will be available here after payment.')}
        </p>
      )}
      {staff && !booking.documentsReady && docs.length > 0 && (
        <ul className="divide-y divide-primary-900/10 border border-primary-900/10 bg-surface">
          {docs.map((d) => <DocumentLink key={d.id} href={d.url} label={d.originalName} type={d.typeLabel} meta={tx('Added by {{value}}', { value: d.uploadedBy ?? tx('staff') })} />)}
        </ul>
      )}
      {staff && ['PENDING', 'CONFIRMED', 'COMPLETED'].includes(booking.status) && <UploadDocument reference={booking.reference} onUploaded={onUploaded} />}
    </section>
  );
}

function DocumentLink({ href, label, type, meta }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <span className="min-w-0">
        <span className="block text-xs uppercase tracking-[0.2em] text-primary-500">{type}</span>
        <span className="block truncate font-medium text-primary-900">{label}</span>
        {meta && <span className="block text-xs text-primary-500">{meta}</span>}
      </span>
      <Button size="sm" variant="secondary" href={href} download>{tx('Download')}</Button>
    </li>
  );
}

// FR-DOC-01: PDF, JPG or PNG up to 10 MB; the server checks the type from the file's content.
function UploadDocument({ reference, onUploaded }) {
  const toast = useToast();
  const [docType, setDocType] = useState('E_TICKET');
  const [file, setFile] = useState(null);
  const [state, setState] = useState({ busy: false, error: null });
  const submit = async (e) => {
    e.preventDefault();
    if (!file) return setState({ busy: false, error: tx('Choose the file to attach.') });
    const body = new FormData();
    body.append('reference', reference);
    body.append('docType', docType);
    body.append('file', file);
    setState({ busy: true, error: null });
    try {
      const r = await api('/documents', { method: 'POST', body });
      toast.success(tx('Document attached'), r.message);
      setFile(null);
      e.target.reset();
      setState({ busy: false, error: null });
      onUploaded?.();
    } catch (err) {
      setState({ busy: false, error: err.details?.file?.[0] ?? err.message });
    }
  };
  return (
    <form onSubmit={submit} noValidate className="grid gap-4 border border-dashed border-primary-900/25 p-4 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
      <Select label={tx('Type')} value={docType} onChange={(e) => setDocType(e.target.value)} options={DOCUMENT_TYPES} />
      <div className="space-y-1.5">
        <label htmlFor="document-file" className="block text-[0.65rem] font-medium uppercase tracking-[0.22em] text-primary-600">{tx('File (PDF, JPG or PNG, up to 10 MB)')}</label>
        <input id="document-file" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full min-w-0 text-sm" aria-describedby={state.error ? 'document-error' : undefined} />
      </div>
      <Button type="submit" loading={state.busy}>{tx('Attach')}</Button>
      {state.error && <p id="document-error" role="alert" className="text-sm font-medium text-danger-700 sm:col-span-3">⚠ {state.error}</p>}
    </form>
  );
}
