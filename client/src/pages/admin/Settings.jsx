// /admin/settings: agency settings. Every change is in the audit log.
// - ENH-09 (KAN-114): the "How was your trip?" email after each trip, and its one reminder, can be turned off.
// - ENH-06 (KAN-111): the longest hold an agent may give a phone booking for a payment link (1 to 72 hours).
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Button, Checkbox, EmptyState, Input, Spinner, useToast } from '../../components/ui';
import { mark, tx } from '../../lib/text.js';

const HOURS_MSG = mark('Enter a whole number of hours from 1 to 72.');
const validHours = (v) => /^\d+$/.test(String(v).trim()) && Number(v) >= 1 && Number(v) <= 72;

export default function Settings() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, settings: null });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [hours, setHours] = useState(''); // the field's draft; the saved value stays in state.settings
  const [hoursError, setHoursError] = useState(null);

  useEffect(() => {
    let live = true;
    setState({ loading: true, error: null, settings: null });
    api('/admin/settings')
      .then((r) => {
        if (!live) return;
        setState({ loading: false, error: null, settings: r?.settings });
        setHours(String(r?.settings?.paymentLinkHoldHours ?? ''));
      })
      .catch((err) => live && setState({ loading: false, error: err.message, settings: null }));
    return () => {
      live = false;
    };
  }, [attempt]);

  // On failure the fields show the saved values again.
  const save = async (changes) => {
    setSaving(true);
    const savedHours = String(state.settings.paymentLinkHoldHours);
    try {
      const r = await api('/admin/settings', { method: 'PATCH', body: changes });
      setState((s) => ({ ...s, settings: r.settings }));
      // An unsaved hours edit survives the review-emails switch; an untouched field shows the value just returned
      // (another administrator may have changed it), so Save never sends an old number back.
      setHours((h) => ('paymentLinkHoldHours' in changes || h === savedHours ? String(r.settings.paymentLinkHoldHours) : h));
      toast.success(r.message);
    } catch (err) {
      if ('paymentLinkHoldHours' in changes) setHours(String(state.settings.paymentLinkHoldHours));
      toast.error('Not saved', err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveHours = (e) => {
    e.preventDefault();
    if (!validHours(hours)) {
      setHoursError(HOURS_MSG);
      return;
    }
    setHoursError(null);
    if (Number(hours) !== state.settings.paymentLinkHoldHours) save({ paymentLinkHoldHours: Number(hours) });
  };

  if (state.loading)
    return (
      <div className="flex justify-center py-16">
        <Spinner label={tx('Loading the settings')} />
      </div>
    );
  if (state.error)
    return (
      <Alert
        tone="danger"
        title={tx('We could not load the settings')}
        action={
          <Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            {tx('Try again')}
          </Button>
        }
      >
        {state.error}
      </Alert>
    );

  if (!state.settings || Object.keys(state.settings).length === 0)
    return (
      <EmptyState title={tx('No agency settings available')}>
        {tx('Email and payment link settings will appear here once agency settings are configured. Contact your agency administrator to set them up.')}
      </EmptyState>
    );

  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{tx('Administration')}</p>
        <h1 className="mt-2 text-4xl">{tx('Settings')}</h1>
      </header>
      <section aria-labelledby="emails-title" className="space-y-3 border border-primary-900/10 bg-surface p-6">
        <h2 id="emails-title" className="text-2xl">
          {tx('Emails to customers')}
        </h2>
        <Checkbox
          checked={state.settings.reviewEmails}
          disabled={saving}
          onChange={(e) => save({ reviewEmails: e.target.checked })}
          label={<span className="font-medium text-primary-900">{tx('Ask for a review after each trip')}</span>}
          description={tx('The day after the return, customers get "How was your trip?" with star links to the review form, and one reminder a week later if they have not reviewed yet. Never sent once the trip is reviewed.')}
        />
      </section>
      <section aria-labelledby="links-title" className="space-y-3 border border-primary-900/10 bg-surface p-6">
        <h2 id="links-title" className="text-2xl">
          {tx('Payment links')}
        </h2>
        <form onSubmit={saveHours} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <Input
            label={tx('Longest hold for a payment link (hours)')}
            className="sm:max-w-xs"
            inputMode="numeric"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            error={hoursError}
            hint={tx('An agent can extend a phone booking\'s hold up to this, from 1 to 72 hours.')}
            disabled={saving}
          />
          <Button type="submit" variant="secondary" className="sm:mt-6" loading={saving}>
            {tx('Save')}
          </Button>
        </form>
      </section>
    </div>
  );
}
