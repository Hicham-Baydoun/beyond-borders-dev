import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Alert, Button, Checkbox, Input, Select } from '../../components/ui';
import SavedTravelers from './SavedTravelers.jsx';
import { useTranslation } from 'react-i18next';
import { localizeError } from '../../lib/formErrors.js';

// The customer's branch: its team sees the account and helps with bookings. A closed branch is not in the list, so
// the customer is asked to choose an open one.
function MyBranch() {
  const { t } = useTranslation();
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
      setResult({ tone: 'success', message: localizeError(r.message, t) });
    } catch (err) {
      setResult({ tone: 'danger', message: localizeError(err.message, t) });
    } finally {
      setSaving(false);
    }
  }
  if (loadError) {
    return <Alert tone="danger" title={t('profilePage.branchLoadError')}><Button variant="secondary" onClick={load}>{t('profilePage.retry')}</Button></Alert>;
  }
  if (!state) return null;
  const current = state.branch && state.branches.some((b) => b.id === state.branch.id) ? String(state.branch.id) : '';
  return (
    <section className="space-y-2">
      <h2 className="text-2xl">{t('profilePage.branchTitle')}</h2>
      <p>{t('profilePage.branchInfo')}</p>
      <Select
        label={t('profilePage.branchLabel')}
        className="max-w-sm"
        value={current}
        disabled={saving}
        placeholder={t('profilePage.branchPlaceholder')}
        options={state.branches.map((b) => ({ value: String(b.id), label: `${b.name} (${b.city})` }))}
        onChange={(e) => change(e.target.value)}
      />
      {result && <Alert tone={result.tone} title={result.message} />}
    </section>
  );
}

export default function Profile() {
  const { t } = useTranslation();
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
    <h1 className="text-4xl">{t('profilePage.title')}</h1><p>{user.name} · {user.email}</p>
    <MyBranch />
    <SavedTravelers />
    {whatsappLoadError && <Alert tone="danger" title={t('profilePage.whatsappLoadError')}>
      <Button variant="secondary" onClick={loadWhatsapp}>{t('profilePage.retry')}</Button></Alert>}
    {whatsapp?.available && <section className="space-y-2"><h2 className="text-2xl">{t('profilePage.whatsappTitle')}</h2>
      <Checkbox checked={whatsapp.optIn} disabled={whatsappSaving} onChange={e => changeWhatsapp(e.target.checked)}
        label={t('profilePage.whatsappLabel')} />
      {whatsappError && <Alert tone="danger" title={localizeError(whatsappError.message, t)} />}</section>}
    <section className="space-y-2"><h2 className="text-2xl">{t('profilePage.downloadTitle')}</h2>
      <Button href="/api/v1/profile/export?format=json" download>{t('profilePage.downloadJson')}</Button>{' '}
      <Button href="/api/v1/profile/export?format=pdf" download>{t('profilePage.downloadPdf')}</Button></section>
    <section className="space-y-3"><h2 className="text-2xl">{t('profilePage.closeTitle')}</h2>
      <p>{t('profilePage.closeInfo')}</p>
      {!open ? <Button variant="danger" onClick={() => setOpen(true)}>{t('profilePage.closeButton')}</Button> :
        <form onSubmit={close} className="space-y-3">
          <Input label={t('profilePage.confirmPassword')} type="password" autoComplete="current-password" revealable required value={password} onChange={e => setPassword(e.target.value)} />
          {error && <Alert tone="danger" title={localizeError(error.message, t)}>{error.details?.code === 'UPCOMING_TRIP' && <Link to="/my-bookings">{t('profilePage.upcoming')}</Link>}</Alert>}
          <Button variant="danger" type="submit" disabled={busy}>{t('profilePage.permanently')}</Button>{' '}
          <Button variant="secondary" disabled={busy} onClick={() => { setOpen(false); setPassword(''); setError(null); }}>{t('profilePage.keep')}</Button>
        </form>}</section></main>;
}

