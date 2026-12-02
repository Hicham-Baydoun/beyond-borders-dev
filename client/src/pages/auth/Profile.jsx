import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Alert, Button, Input } from '../../components/ui';
import { useTranslation } from 'react-i18next';

export default function Profile() {
  const { t } = useTranslation();
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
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
    <section className="space-y-2"><h2 className="text-2xl">{t('profilePage.downloadTitle')}</h2>
      <Button href="/api/v1/profile/export?format=json" download>{t('profilePage.downloadJson')}</Button>{' '}
      <Button href="/api/v1/profile/export?format=pdf" download>{t('profilePage.downloadPdf')}</Button></section>
    <section className="space-y-3"><h2 className="text-2xl">{t('profilePage.closeTitle')}</h2>
      <p>{t('profilePage.closeInfo')}</p>
      {!open ? <Button variant="danger" onClick={() => setOpen(true)}>{t('profilePage.closeButton')}</Button> :
        <form onSubmit={close} className="space-y-3">
          <Input label={t('profilePage.confirmPassword')} type="password" autoComplete="current-password" revealable required value={password} onChange={e => setPassword(e.target.value)} />
          {error && <Alert tone="danger" title={t('formErrors.generic')}>{error.details?.code === 'UPCOMING_TRIP' && <Link to="/my-bookings">{t('profilePage.upcoming')}</Link>}</Alert>}
          <Button variant="danger" type="submit" disabled={busy}>{t('profilePage.permanently')}</Button>{' '}
          <Button variant="secondary" disabled={busy} onClick={() => { setOpen(false); setPassword(''); setError(null); }}>{t('profilePage.keep')}</Button>
        </form>}</section></main>;
}

