import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Alert, Button, Checkbox, Input, Select } from '../../components/ui';
import SavedTravelers from './SavedTravelers.jsx';

// The customer's branch: its team sees the account and helps with bookings. A closed branch is not in the list, so
// the customer is asked to choose an open one.
function MyBranch() {
  const [state, setState] = useState(null); // { branch, branches }
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null); // { tone, message }
  const load = useCallback(() => {
    setLoadError(null);
    api('/profile/branch').then(setState).catch(setLoadError);
  }, []);
  useEffect(load, [load]);
  async function change(branchId) {
    if (!branchId || saving) return;
    setSaving(true);
    setResult(null);
    try {
      const r = await api('/profile/branch', { method: 'PUT', body: { branchId: Number(branchId) } });
      setState(r);
      setResult({ tone: 'success', message: r.message });
    } catch (err) {
      setResult({ tone: 'danger', message: err.message });
    } finally {
      setSaving(false);
    }
  }
  if (loadError) {
    return <Alert tone="danger" title="Your branch could not be loaded."><Button variant="secondary" onClick={load}>Try again</Button></Alert>;
  }
  if (!state) return null;
  const current = state.branch && state.branches.some((b) => b.id === state.branch.id) ? String(state.branch.id) : '';
  return (
    <section className="space-y-2">
      <h2 className="text-2xl">My branch</h2>
      <p>The team at this branch can see your account and help you with your bookings.</p>
      <Select
        label="Branch"
        className="max-w-sm"
        value={current}
        disabled={saving}
        placeholder="Choose the branch nearest to you"
        options={state.branches.map((b) => ({ value: String(b.id), label: `${b.name} (${b.city})` }))}
        onChange={(e) => change(e.target.value)}
      />
      {result && <Alert tone={result.tone} title={result.message} />}
    </section>
  );
}

export default function Profile() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // ENH-12 (KAN-117): { available, optIn }; the section only shows when the site has WhatsApp on.
  const [whatsapp, setWhatsapp] = useState(null);
  const [whatsappError, setWhatsappError] = useState(null);
  // A failed load is shown with a retry, never taken for "WhatsApp is off".
  const [whatsappLoadError, setWhatsappLoadError] = useState(null);
  const loadWhatsapp = useCallback(() => {
    setWhatsappLoadError(null);
    api('/profile/whatsapp').then(setWhatsapp).catch(setWhatsappLoadError);
  }, []);
  useEffect(loadWhatsapp, [loadWhatsapp]);
  // One save at a time: the box is disabled until the answer comes, so two clicks never race.
  const [whatsappSaving, setWhatsappSaving] = useState(false);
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
    <MyBranch />
    <SavedTravelers />
    {whatsappLoadError && <Alert tone="danger" title="Your WhatsApp setting could not be loaded.">
      <Button variant="secondary" onClick={loadWhatsapp}>Try again</Button></Alert>}
    {whatsapp?.available && <section className="space-y-2"><h2 className="text-2xl">WhatsApp updates</h2>
      <Checkbox checked={whatsapp.optIn} disabled={whatsappSaving} onChange={e => changeWhatsapp(e.target.checked)}
        label="Send my booking confirmations, payment links, reminders and new travel documents on WhatsApp too, to the phone number on my account." />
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
