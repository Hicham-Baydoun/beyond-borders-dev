// ENH-07 (KAN-112): "Saved travelers" on the profile page. The customer adds, edits and deletes the people they
// book for; the booking form then fills them in with one click. Passports show only their last 3 characters, so
// editing keeps the saved number unless a new one is typed. Bookings already made keep their own copies.
import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AGENCY_TIME_ZONE, MAX_SAVED_TRAVELERS, savedTravelerCreateSchema, savedTravelerUpdateSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { formatDay } from '../../lib/format.js';
import { passportState } from '../../lib/savedTravelers.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Badge, Button, ConfirmDialog, Modal, Spinner, useToast } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import { mark, tx } from '../../lib/text.js';

const agencyToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: AGENCY_TIME_ZONE }).format(new Date());
const PASSPORT_BADGE = {
  expired: { tone: 'danger', icon: '✕', label: mark('Passport expired') },
  soon: { tone: 'warning', icon: '!', label: mark('Expires within 6 months') },
};

export default function SavedTravelers() {
  const toast = useToast();
  const location = useLocation();
  const [state, setState] = useState({ loading: true, error: null, travelers: [] });
  const [editing, setEditing] = useState(null); // {} to add, a saved traveler to edit
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api('/profile/travelers')
      .then((r) => setState({ loading: false, error: null, travelers: r.travelers }))
      .catch((err) => setState({ loading: false, error: err.message, travelers: [] }));
  }, []);
  useEffect(load, [load]);

  // The passport reminder email links to /profile#saved-travelers: scroll here once the list is shown.
  useEffect(() => {
    if (!state.loading && location.hash === '#saved-travelers') document.getElementById('saved-travelers')?.scrollIntoView();
  }, [state.loading, location.hash]);

  async function remove() {
    setBusy(true);
    try {
      await api(`/profile/travelers/${deleting.id}`, { method: 'DELETE' });
      toast.success(tx('Deleted'), tx('{{fullName}} is no longer saved. Bookings already made keep their details.', { fullName: deleting.fullName }));
      setDeleting(null);
      load();
    } catch (err) {
      toast.error('Not deleted', err.message);
    } finally {
      setBusy(false);
    }
  }

  const today = agencyToday();
  const full = state.travelers.length >= MAX_SAVED_TRAVELERS;
  return (
    <section id="saved-travelers" className="space-y-3" aria-labelledby="saved-travelers-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="saved-travelers-title" className="text-2xl">{tx('Saved travelers')}</h2>
        {!state.loading && !state.error && (
          <Button size="sm" variant="secondary" disabled={full} onClick={() => setEditing({})}>{tx('Add a traveler')}</Button>
        )}
      </div>
      <p className="text-sm text-primary-600">
        {tx('The people you travel with. When you book, choose them instead of typing their passport details again.{{value}}', { value: full && tx(' You have {{MAX_SAVED_TRAVELERS}}, the most an account keeps.', { MAX_SAVED_TRAVELERS }) })}
      </p>
      {state.loading ? (
        <Spinner label={tx('Loading your saved travelers')} />
      ) : state.error ? (
        <Alert tone="danger" title={tx('Your saved travelers could not be loaded.')} action={<Button size="sm" variant="secondary" onClick={load}>{tx('Try again')}</Button>}>
          {state.error}
        </Alert>
      ) : state.travelers.length === 0 ? (
        <p className="border border-dashed border-primary-900/20 p-4 text-sm text-primary-600">
          {tx('No saved travelers yet. Add one here, or tick “Save these travelers for next time” when you book.')}
        </p>
      ) : (
        <ul className="divide-y divide-primary-900/10 border border-primary-900/10 bg-surface">
          {state.travelers.map((t) => {
            const badge = PASSPORT_BADGE[passportState(t.passportExpiry, today)];
            return (
              <li key={t.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="break-words font-medium text-primary-900">{t.fullName}</p>
                  <p className="text-sm text-primary-600">
                    {tx('Born {{dateOfBirth}} · Passport', { dateOfBirth: formatDay(t.dateOfBirth) })} <span className="tabular-nums">{t.passportNo}</span>{tx(', expires {{passportExpiry}}', { passportExpiry: formatDay(t.passportExpiry) })}
                  </p>
                  {badge && <Badge tone={badge.tone} icon={badge.icon}>{tx(badge.label)}</Badge>}
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(t)} aria-label={tx('Edit {{fullName}}', { fullName: t.fullName })}>{tx('Edit')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setDeleting(t)} aria-label={tx('Delete {{fullName}}', { fullName: t.fullName })}>{tx('Delete')}</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing && (
        <SavedTravelerDialog
          traveler={editing.id ? editing : null}
          onClose={() => setEditing(null)}
          onSaved={(r) => {
            setEditing(null);
            toast.success(tx('Saved'), r.message);
            load();
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleting)}
        title={deleting ? tx('Delete {{fullName}}?', { fullName: deleting.fullName }) : ''}
        confirmLabel={tx('Delete')}
        cancelLabel={tx('Keep')}
        danger
        loading={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={remove}
      >
        <p>{tx('They will no longer be offered when you book. Bookings you already made keep their details.')}</p>
      </ConfirmDialog>
    </section>
  );
}

// traveler: null to add one.
function SavedTravelerDialog({ traveler, onClose, onSaved }) {
  const editing = Boolean(traveler);
  const form = useApiForm(editing ? savedTravelerUpdateSchema : savedTravelerCreateSchema, {
    fullName: traveler?.fullName ?? '',
    dateOfBirth: traveler?.dateOfBirth ?? '',
    passportNo: '',
    passportExpiry: traveler?.passportExpiry ?? '',
  });
  const onSubmit = form.submit(async (values) => {
    const r = await api(editing ? `/profile/travelers/${traveler.id}` : '/profile/travelers', { method: editing ? 'PATCH' : 'POST', body: values });
    onSaved(r);
  });
  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!form.formState.isSubmitting}
      title={editing ? tx('Edit {{fullName}}', { fullName: traveler.fullName }) : tx('Add a traveler')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={form.formState.isSubmitting}>{tx('Cancel')}</Button>
          <Button type="submit" form="saved-traveler-form" loading={form.formState.isSubmitting}>{tx('Save')}</Button>
        </>
      }
    >
      <form id="saved-traveler-form" onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><FormError form={form} /></div>
        <FormInput form={form} name="fullName" label={tx('Full name, as in the passport')} autoComplete="off" required />
        <FormInput form={form} name="dateOfBirth" label={tx('Date of birth')} type="date" required />
        <FormInput
          form={form}
          name="passportNo"
          label={tx('Passport number')}
          autoComplete="off"
          required={!editing}
          hint={editing ? tx('Leave empty to keep the passport ending in {{value}}.', { value: traveler.passportNo.slice(-3) }) : undefined}
        />
        <FormInput form={form} name="passportExpiry" label={tx('Passport expiry date')} type="date" required />
      </form>
    </Modal>
  );
}
