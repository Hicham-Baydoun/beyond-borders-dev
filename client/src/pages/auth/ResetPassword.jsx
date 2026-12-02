// Opens the emailed password link: /reset-password?token=... (FR-ACC-05).
// New staff get the same page with ?welcome=1 to choose their first password (FR-ACC-06).
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { newPassword, PASSWORD_HINT } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Button } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import AuthShell from './AuthShell.jsx';
import { useTranslation } from 'react-i18next';

// Same password rule as the server, plus "type it twice" (only the client needs the repeat).
export default function ResetPassword() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token');
  const welcome = params.get('welcome') === '1';
  const [done, setDone] = useState(false);
  const schema = z.object({ newPassword, repeat: z.string() }).refine((v) => v.newPassword === v.repeat, { path: ['repeat'], message: t('resetPassword.mismatch') });
  const form = useApiForm(schema, { newPassword: '', repeat: '' });

  const onSubmit = form.submit(async ({ newPassword: password }) => {
    await api('/auth/password/reset', { method: 'POST', body: { token, newPassword: password } });
    setDone(true);
  });

  const title = welcome ? t('resetPassword.welcomeTitle') : t('resetPassword.newTitle');

  if (!token) {
    return (
      <AuthShell title={title}>
        <div className="space-y-4">
          <Alert tone="danger">{t('resetPassword.incomplete')}</Alert>
          <Button to="/forgot-password" variant="secondary" className="w-full">{t('resetPassword.requestLink')}</Button>
        </div>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title={t('resetPassword.saved')}>
        <div className="space-y-4">
          <Alert tone="success">
            {welcome ? t('resetPassword.savedWelcome') : t('resetPassword.savedOther')}
          </Alert>
          <Button to="/login" className="w-full">{t('resetPassword.login')}</Button>
        </div>
      </AuthShell>
    );
  }

  // Link problems (not valid, used or expired) come back as a form-level error with a way forward.
  const linkProblem = form.serverError && [400, 409, 410].includes(form.serverError.status);

  return (
    <AuthShell
      title={title}
      subtitle={welcome ? t('resetPassword.welcomeSubtitle') : (i18n.language === 'ar' ? t('passwordHint') : PASSWORD_HINT)}
      footer={<Link to="/login" className="font-semibold text-primary-700 hover:text-primary-900">{t('forgotPassword.back')}</Link>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError
          form={form}
          action={
            linkProblem && !welcome ? <Button size="sm" variant="secondary" to="/forgot-password">{t('resetPassword.getNewLink')}</Button> : null
          }
        />
        <FormInput form={form} name="newPassword" label={t('resetPassword.newPassword')} type="password" autoComplete="new-password" hint={i18n.language === 'ar' ? t('passwordHint') : PASSWORD_HINT} revealable required />
        <FormInput form={form} name="repeat" label={t('resetPassword.repeat')} type="password" autoComplete="new-password" revealable required />
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>{t('resetPassword.save')}</Button>
      </form>
    </AuthShell>
  );
}

