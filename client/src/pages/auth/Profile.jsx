import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Alert, Button, Checkbox, Input } from '../../components/ui';

export default function Profile() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // ENH-12 (KAN-117): { available, optIn }; the section only shows when the site has WhatsApp on.
  const [whatsapp, setWhatsapp] = useState(null);
  const [whatsappLoading, setWhatsappLoading] = useState(true);
  const [whatsappLoadError, setWhatsappLoadError] = useState(null);
  const [whatsappError, setWhatsappError] = useState(null);
  const [whatsappSaving, setWhatsappSaving] = useState(false);
  const loadWhatsapp = useCallback(async () => {
    setWhatsappLoading(true);
    setWhatsappLoadError(null);
    try { setWhatsapp(await api('/profile/whatsapp')); }
    catch (err) { setWhatsappLoadError(err); }
    finally { setWhatsappLoading(false); }
  }, []);
  useEffect(() => { void loadWhatsapp(); }, [loadWhatsapp]);
  async function changeWhatsapp(optIn) {
    if (whatsappSaving) return;
    setWhatsappSaving(true);
    setWhatsappError(null);
    try { setWhatsapp(await api('/profile/whatsapp', { method: 'PUT', body: { optIn } })); }
    catch (err) { setWhatsappError(err); }
    finally { setWhatsappSaving(false); }
  }
  async function close(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/profile', { method: 'DELETE', body: { password } });
      setUser(null);
      navigate('/', { replace: true });
    } catch (err) { setError(err); setPassword(''); }
    finally { setBusy(false); }
  }
  return <main className="space-y-6">
    <h1 className="text-4xl">My profile</h1><p>{user.name} · {user.email}</p>
    {whatsappLoadError && <Alert tone="warning" title="Could not load WhatsApp preference" action={<Button size="sm" variant="secondary" onClick={loadWhatsapp} disabled={whatsappLoading}>{whatsappLoading ? 'Loading…' : 'Try again'}</Button>}>{whatsappLoadError.message}</Alert>}
    {whatsapp?.available && <section className="space-y-2"><h2 className="text-2xl">WhatsApp updates</h2>
      <Checkbox checked={whatsapp.optIn} disabled={whatsappLoading || whatsappSaving} onChange={e => changeWhatsapp(e.target.checked)}
        label="Send my booking confirmations, payment links, reminders and new travel documents on WhatsApp too."
        description="Messages go to the phone number on your account." />
      {whatsappError && <Alert tone="danger" title={whatsappError.message} />}</section>}
    <section className="space-y-2"><h2 className="text-2xl">Download my data</h2>
      <Button href="/api/v1/profile/export?format=json" download>Download JSON</Button>{' '}
      <Button href="/api/v1/profile/export?format=pdf" download>Download PDF</Button></section>
    <section className="space-y-3"><h2 className="text-2xl">Close my account</h2>
      <p>Closing your account permanently removes your sign-in and personal profile. The agency keeps past booking and payment records.</p>
      {!open ? <Button variant="danger" onClick={() => setOpen(true)}>Close my account</Button> :
        <form onSubmit={close} className="space-y-3">
                    <Input label="Confirm your password" type="password" autoComplete="current-password" revealable required value={password} onChange={e => setPassword(e.target.value)} />
          {error && <Alert tone="danger" title={error.message}>{error.details?.code === 'UPCOMING_TRIP' && <Link to="/my-bookings">View my bookings</Link>}</Alert>}
          <Button variant="danger" type="submit" disabled={busy}>Permanently close account</Button>{' '}
          <Button variant="secondary" disabled={busy} onClick={() => { setOpen(false); setPassword(''); setError(null); }}>Keep account</Button>
        </form>}</section></main>;
}

