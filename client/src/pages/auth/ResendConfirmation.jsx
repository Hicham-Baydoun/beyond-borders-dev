// "Send me a new confirmation link" (FR-ACC-02). The server answers the same for every email.
import { useState } from 'react';
import { useChallenge } from './Turnstile.jsx';
import { api } from '../../lib/api.js';
import { Alert, Button, Input } from '../../components/ui';
import { useTranslation } from 'react-i18next';

export default function ResendConfirmation({ defaultEmail = '' }) {
  const { t } = useTranslation();
  const challenge = useChallenge();
  const [email, setEmail] = useState(defaultEmail);
  const [state, setState] = useState({ busy: false, message: null, error: null });

  const submit = async (e) => {
    e.preventDefault();
    setState({ busy: true, message: null, error: null });
    try {
      await api('/auth/confirm/resend', { method: 'POST', body: { email, challengeToken: challenge.token } }).finally(challenge.reset);
      setState({ busy: false, message: t('confirmation.resend'), error: null });
    } catch (err) {
      setState({ busy: false, message: null, error: err.details?.email?.length ? t('resend.email') : t('formErrors.generic') });
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <Input label={t('resend.email')} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={state.error} required />
      {challenge.widget}
      <Button type="submit" variant="secondary" className="w-full" loading={state.busy}>
        {t('resend.button')}
      </Button>
      {state.message && <Alert tone="success">{state.message}</Alert>}
    </form>
  );
}

