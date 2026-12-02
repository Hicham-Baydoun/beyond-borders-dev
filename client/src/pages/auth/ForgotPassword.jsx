// "Forgot password" (FR-ACC-05): asks for a reset link. The server gives the same answer for every
// email, so this page never reveals whether an account exists.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { emailOnlySchema } from '@bb/shared';
import { useChallenge } from './Turnstile.jsx';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Button } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import AuthShell from './AuthShell.jsx';
import { useTranslation } from 'react-i18next';

export default function ForgotPassword() {
  const { t } = useTranslation();
  const challenge = useChallenge();
  const [sentTo, setSentTo] = useState(null);
  const form = useApiForm(emailOnlySchema, { email: '' });

  const onSubmit = form.submit(async ({ email }) => {
    await api('/auth/password/forgot', { method: 'POST', body: { email, challengeToken: challenge.token } }).finally(challenge.reset);
    setSentTo(email);
  });

  return (
    <AuthShell
      title={t('forgotPassword.title')}
      subtitle={t('forgotPassword.subtitle')}
      footer={
        <Link to="/login" className="font-semibold text-primary-700 hover:text-primary-900">{t('forgotPassword.back')}</Link>
      }
    >
      {sentTo ? (
        <div className="space-y-4">
          <Alert tone="success" title={t('forgotPassword.checkInbox')}>
            {t('forgotPassword.sent', { email: sentTo })}
          </Alert>
          <p className="text-sm text-primary-600">
            {t('forgotPassword.nothing')}{' '}
            <button type="button" className="font-semibold text-primary-700 underline" onClick={() => setSentTo(null)}>
              {t('forgotPassword.retry')}
            </button>
            .
          </p>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormError form={form} />
          <FormInput form={form} name="email" label={t('resend.email')} type="email" autoComplete="email" required />
          {challenge.widget}
          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>{t('forgotPassword.sendLink')}</Button>
        </form>
      )}
    </AuthShell>
  );
}

