// /admin/settings: agency settings. ENH-09 (KAN-114): the "How was your trip?" email after each trip, and its one
// reminder a week later, can be turned off. Every change is in the audit log.
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Spinner, useToast } from '../../components/ui';

export default function Settings() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, settings: null });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api('/admin/settings')
      .then((r) => setState({ loading: false, error: null, settings: r.settings }))
      .catch((err) => setState({ loading: false, error: err.message, settings: null }));
  }, []);

  const save = async (changes) => {
    setSaving(true);
    try {
      const r = await api('/admin/settings', { method: 'PATCH', body: changes });
      setState((s) => ({ ...s, settings: r.settings }));
      toast.success(r.message);
    } catch (err) {
      toast.error('Not saved', err.message);
    } finally {
      setSaving(false);
    }
  };

  if (state.loading)
    return (
      <div className="flex justify-center py-16">
        <Spinner label="Loading the settings" />
      </div>
    );
  if (state.error)
    return (
      <Alert tone="danger" title="We could not load the settings">
        {state.error}
      </Alert>
    );

  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">Administration</p>
        <h1 className="mt-2 text-4xl">Settings</h1>
      </header>
      <section aria-labelledby="emails-title" className="space-y-3 border border-primary-900/10 bg-surface p-6">
        <h2 id="emails-title" className="text-2xl">
          Emails to customers
        </h2>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 accent-primary-900"
            checked={state.settings.reviewEmails}
            disabled={saving}
            onChange={(e) => save({ reviewEmails: e.target.checked })}
          />
          <span>
            <span className="block font-medium text-primary-900">Ask for a review after each trip</span>
            <span className="block text-sm text-primary-600">
              The day after the return, customers get &quot;How was your trip?&quot; with star links to the review form,
              and one reminder a week later if they have not reviewed yet. Never sent once the trip is reviewed.
            </span>
          </span>
        </label>
      </section>
      <section aria-labelledby="links-title" className="space-y-3 border border-primary-900/10 bg-surface p-6">
        <h2 id="links-title" className="text-2xl">Payment links</h2>
        <label className="block max-w-xs space-y-1.5">
          <span className="block text-[0.65rem] font-medium uppercase tracking-[0.22em] text-primary-600">Longest hold for a payment link (hours)</span>
          <input
            type="number"
            min="1"
            max="72"
            className="w-full border border-primary-900/20 bg-paper px-3 py-2"
            defaultValue={state.settings.paymentLinkHoldHours}
            disabled={saving}
            onBlur={(e) => Number(e.target.value) !== state.settings.paymentLinkHoldHours && save({ paymentLinkHoldHours: Number(e.target.value) })}
          />
          <span className="block text-xs text-primary-500">An agent can extend a phone booking&apos;s hold up to this, from 1 to 72 hours.</span>
        </label>
      </section>
    </div>
  );
}
