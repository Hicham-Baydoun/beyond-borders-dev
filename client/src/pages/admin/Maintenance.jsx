// /admin/maintenance: announce planned maintenance and keep the maintenance log (NFR-AVA-01).
// Rules (checked by the server): at least 24 hours' notice, between 00:00 and 06:00 agency time.
// Announced notices appear in the banner on every page (components/MaintenanceBanner.jsx).
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { api } from '../../lib/api.js';
import { agencyDateTimeToIso, formatWindow } from '../../lib/agencyTime.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Badge, Button, Card, Modal, Spinner, Table, Textarea, useToast } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import { mark, tx } from '../../lib/text.js';

const time = z.string().regex(/^\d{2}:\d{2}$/, mark('Enter a time, for example 01:00.'));
const scheduleSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, mark('Choose the night of the maintenance.')),
  startTime: time,
  endTime: time,
  message: z.string().trim().min(10, mark('Say what will be unavailable (at least 10 characters).')).max(300, mark('Keep it under 300 characters.')),
});
const actualSchema = z.object({ date: scheduleSchema.shape.date, startTime: time, endTime: time });

function status(n, now) {
  if (n.cancelledAt) return <Badge tone="neutral" icon="–">{tx('Cancelled')}</Badge>;
  if (n.actualStart) return <Badge tone="success" icon="✓">{tx('Done, logged')}</Badge>;
  if (new Date(n.endsAt) < now) return <Badge tone="warning" icon="!">{tx('Log actual times')}</Badge>;
  return <Badge tone="primary" icon="◷">{tx('Announced')}</Badge>;
}

function RecordActualDialog({ notice, onClose, onSaved }) {
  const form = useApiForm(actualSchema, { date: '', startTime: '', endTime: '' });
  const onSubmit = form.submit(async ({ date, startTime, endTime }) => {
    const r = await api(`/admin/maintenance/${notice.id}/actual`, {
      method: 'PATCH',
      body: { actualStart: agencyDateTimeToIso(date, startTime), actualEnd: agencyDateTimeToIso(date, endTime) },
    });
    onSaved(r);
  });
  return (
    <Modal open onClose={onClose} title={tx('Record what really happened')} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>{tx('Announced: {{startsAt}} (Beirut time).', { startsAt: formatWindow(notice.startsAt, notice.endsAt) })}</p>
        <FormError form={form} />
        <FormInput form={form} name="date" label={tx('Night (date)')} type="date" required />
        <div className="grid grid-cols-2 gap-3">
          <FormInput form={form} name="startTime" label={tx('Actual start')} type="time" required />
          <FormInput form={form} name="endTime" label={tx('Actual end')} type="time" required />
        </div>
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>{tx('Cancel')}</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{tx('Save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Maintenance() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, notices: [] });
  const [recording, setRecording] = useState(null);
  const form = useApiForm(scheduleSchema, { date: '', startTime: '01:00', endTime: '02:00', message: '' });

  const load = useCallback(() => {
    api('/admin/maintenance')
      .then((r) => setState({ loading: false, error: null, notices: r.notices }))
      .catch((err) => setState({ loading: false, error: err.message, notices: [] }));
  }, []);
  useEffect(load, [load]);

  const onSubmit = form.submit(async ({ date, startTime, endTime, message }) => {
    const r = await api('/admin/maintenance', {
      method: 'POST',
      body: { startsAt: agencyDateTimeToIso(date, startTime), endsAt: agencyDateTimeToIso(date, endTime), message },
    });
    toast.success(tx('Maintenance announced'), r.message);
    form.reset({ date: '', startTime: '01:00', endTime: '02:00', message: '' });
    load();
  });

  const cancel = async (n) => {
    try {
      await api(`/admin/maintenance/${n.id}/cancel`, { method: 'POST' });
      toast.success(tx('Maintenance cancelled'), tx('The notice no longer shows on the site.'));
      load();
    } catch (err) {
      toast.error('Not cancelled', err.message);
    }
  };

  const now = new Date();
  const columns = [
    { key: 'window', header: tx('When (Beirut time)'), render: (n) => formatWindow(n.startsAt, n.endsAt) },
    { key: 'message', header: tx('Message'), render: (n) => <span className="block max-w-xs whitespace-normal">{n.message}</span> },
    { key: 'status', header: tx('Status'), render: (n) => status(n, now) },
    {
      key: 'actual',
      header: tx('Actual'),
      render: (n) => (n.actualStart ? formatWindow(n.actualStart, n.actualEnd) : '—'),
    },
    {
      key: 'actions',
      header: tx('Actions'),
      align: 'right',
      render: (n) =>
        n.cancelledAt ? null : new Date(n.startsAt) > now ? (
          <Button size="sm" variant="secondary" onClick={() => cancel(n)}>{tx('Cancel')}</Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setRecording(n)}>{tx('Log actual times')}</Button>
        ),
    },
  ];

  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{tx('Administration')}</p>
        <h1 className="mt-2 text-4xl">{tx('Planned maintenance')}</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          {tx('Announce maintenance at least 24 hours ahead, between 00:00 and 06:00 Beirut time. Every page shows the notice until it ends. Afterwards, log the real times for the monthly availability report.')}
        </p>
      </header>

      <Card>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <h2 className="font-display text-2xl">{tx('Announce maintenance')}</h2>
          <FormError form={form} />
          <div className="grid gap-3 sm:grid-cols-3">
            <FormInput form={form} name="date" label={tx('Night (date)')} type="date" required />
            <FormInput form={form} name="startTime" label={tx('Start')} type="time" required />
            <FormInput form={form} name="endTime" label={tx('End')} type="time" required />
          </div>
          <Textarea
            label={tx('Message for customers and staff')}
            rows={2}
            required
            placeholder={tx('Bookings and payments are paused for a system upgrade.')}
            error={form.formState.errors.message?.message}
            {...form.register('message')}
          />
          <Button type="submit" loading={form.formState.isSubmitting}>{tx('Announce')}</Button>
        </form>
      </Card>

      {state.loading ? (
        <div className="flex justify-center py-12"><Spinner label={tx('Loading notices')} /></div>
      ) : state.error ? (
        <Alert tone="danger" title={tx('We could not load the maintenance notices')}>{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.notices} caption={tx('Maintenance notices')} empty={tx('No maintenance announced yet.')} />
      )}

      {recording && (
        <RecordActualDialog
          notice={recording}
          onClose={() => setRecording(null)}
          onSaved={(r) => {
            setRecording(null);
            if (r.insideNightWindow && r.insideAnnouncedWindow) toast.success(tx('Logged'), tx('It stayed inside the announced window.'));
            else toast.error('Logged, outside the rules', 'The time outside the announced window counts as downtime.');
            load();
          }}
        />
      )}
    </div>
  );
}
