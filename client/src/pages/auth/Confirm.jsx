// Opens the email confirmation link (FR-ACC-02): /confirm?token=...
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Alert, Button, Spinner } from '../../components/ui';
import AuthShell from './AuthShell.jsx';
import ResendConfirmation from './ResendConfirmation.jsx';
import { useTranslation } from 'react-i18next';

export default function Confirm() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token');
  const [state, setState] = useState(token ? { status: 'loading' } : { status: 'error', code: 400 });
  const sent = useRef(false); // a link works once, so never send it twice (React strict mode runs effects twice)

  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    api('/auth/confirm', { method: 'POST', body: { token } })
      .then(() => setState({ status: 'ok' }))
      .catch((err) => setState({ status: 'error', code: err.status }));
  }, [token]);

  if (state.status === 'loading') {
    return (
      <AuthShell title={t('confirmation.loadingTitle')}>
        <div className="flex justify-center py-6"><Spinner label={t('confirmation.loadingTitle')} /></div>
      </AuthShell>
    );
  }

  if (state.status === 'ok' || state.code === 409) {
    return (
      <AuthShell title={state.status === 'ok' ? t('confirmation.confirmed') : t('confirmation.already')}>
        <div className="space-y-4">
          <Alert tone="success">{t('confirmation.confirmed')}</Alert>
          <Button to="/login" className="w-full">{t('resetPassword.login')}</Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t('confirmation.failed')}>
      <div className="space-y-4">
        <Alert tone="danger">{state.code === 400 ? t('confirmation.incomplete') : t('confirmation.failed')}</Alert>
        <p className="text-sm text-slate-600">{t('confirmation.resend')}</p>
        <ResendConfirmation />
      </div>
    </AuthShell>
  );
}

