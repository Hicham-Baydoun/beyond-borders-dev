// /admin/emails: the email outbox (FR-NOT-01, Table 27). Emails that could not be sent are retried every 10 minutes
// for 24 hours; after that they are Failed and an administrator can send them again.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Table, useToast } from '../../components/ui';

const TABS = [
  { key: 'FAILED', label: 'Failed' },
  { key: 'WAITING', label: 'Waiting' },
  { key: 'SENT', label: 'Sent' },
];
// ENH-12 (KAN-117): emails and WhatsApp messages share the outbox.
const CHANNELS = [
  { key: '', label: 'All' },
  { key: 'EMAIL', label: 'Email' },
  { key: 'WHATSAPP', label: 'WhatsApp' },
];
const TONE = { SENT: ['success', '✓', 'Sent'], WAITING: ['warning', '◷', 'Waiting'], FAILED: ['danger', '✕', 'Failed'] };
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export default function EmailOutbox() {
  const toast = useToast();
  const [tab, setTab] = useState('FAILED');
  const [channel, setChannel] = useState('');
  const [state, setState] = useState({ loading: true, error: null, emails: [] });
  const [busy, setBusy] = useState(null);
  const latest = useRef(0);
  // Bumped after a resend: the effect then reloads with the filters shown at that moment, not those of the click.
  const [reloads, setReloads] = useState(0);

  const load = useCallback(() => {
    // Only the answer to the latest request is shown: after a quick switch from All to WhatsApp, a slower answer
    // for All must not replace the WhatsApp list.
    const request = ++latest.current;
    setState((s) => ({ ...s, loading: true }));
    api(`/admin/emails?status=${tab}${channel ? `&channel=${channel}` : ''}`)
      .then((r) => request === latest.current && setState({ loading: false, error: null, emails: r.emails }))
      .catch((err) => request === latest.current && setState({ loading: false, error: err.message, emails: [] }));
  }, [tab, channel]);
  useEffect(load, [load, reloads]);

  const resend = async (email) => {
    setBusy(email.id);
    try {
      const r = await api(`/admin/emails/${email.id}/resend`, { method: 'POST' });
      toast.success('Resent', r.message);
      setReloads((n) => n + 1);
    } catch (err) {
      toast.error('Not resent', err.message);
    } finally {
      setBusy(null);
    }
  };

  const columns = [
    { key: 'channel', header: 'By', render: (e) => (e.channel === 'WHATSAPP' ? 'WhatsApp' : 'Email') },
    { key: 'to', header: 'To', render: (e) => e.recipient },
    { key: 'subject', header: 'Subject', render: (e) => <span className="block max-w-[22rem] truncate">{e.subject}</span> },
    { key: 'status', header: 'Status', render: (e) => { const [tone, icon, text] = TONE[e.status]; return <Badge tone={tone} icon={icon}>{text}</Badge>; } },
    { key: 'attempts', header: 'Tries', align: 'right', render: (e) => e.attempts },
    { key: 'when', header: tab === 'SENT' ? 'Sent' : 'Queued', render: (e) => when(tab === 'SENT' ? e.sentAt : e.createdAt) },
    ...(tab === 'WAITING' ? [{ key: 'next', header: 'Next try', render: (e) => when(e.nextTryAt) }] : []),
    ...(tab === 'FAILED' ? [{ key: 'action', header: <span className="sr-only">Action</span>, align: 'right', render: (e) => <Button size="sm" loading={busy === e.id} onClick={() => resend(e)}>Resend</Button> }] : []),
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">Administration</p>
        <h1 className="mt-2 text-4xl">Email outbox</h1>
        <p className="mt-2 max-w-2xl text-primary-600">Confirmations, receipts, cancellation notices, document notices and reminders, by email and, for customers who chose it, on WhatsApp. A message that cannot be sent is tried again every 10 minutes for 24 hours.</p>
      </header>
      <div role="group" aria-label="Show emails" className="flex gap-2">
        {TABS.map((t) => (
          <Button key={t.key} size="sm" variant={tab === t.key ? 'primary' : 'secondary'} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</Button>
        ))}
      </div>
      <div role="group" aria-label="Show channel" className="flex gap-2">
        {CHANNELS.map((c) => (
          <Button key={c.key || 'all'} size="sm" variant={channel === c.key ? 'primary' : 'secondary'} aria-pressed={channel === c.key} onClick={() => setChannel(c.key)}>{c.label}</Button>
        ))}
      </div>
      {state.error ? (
        <Alert tone="danger" title="We could not load the outbox">{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.emails} caption="Emails" empty={state.loading ? 'Loading…' : tab === 'FAILED' ? 'No failed emails.' : 'Nothing here.'} />
      )}
    </div>
  );
}
