// Customer registration (FR-ACC-01). Public registration creates customer accounts only.
// Built with the shared form pattern (KAN-83): the password rule is the server's own schema from @bb/shared.
// The new account waits for the emailed link (FR-ACC-02), unless the site has email confirmation switched off
// (REQUIRE_EMAIL_CONFIRMATION=false, docs/operations/email.md): the customer is then logged in straight away.
// The customer chooses the branch nearest to them: its team sees the account (other branches don't).
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { PASSWORD_HINT, registerSchema } from '@bb/shared';
import { useChallenge } from './Turnstile.jsx';
import { api } from '../../lib/api.js';
import { roleHome, useAuth } from '../../lib/auth.jsx';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Button, Checkbox, Select } from '../../components/ui';
import { FormError, FormInput, fieldError } from '../../components/ui/FormField.jsx';
import AuthShell from './AuthShell.jsx';
import ResendConfirmation from './ResendConfirmation.jsx';
import i18n from '../../lib/i18n.js';
import { useTranslation } from 'react-i18next';
import { localizeError } from '../../lib/formErrors.js';

export default function Register() {
  const { t } = useTranslation();
  const challenge = useChallenge();
  const { user, login } = useAuth();
  const navigate = useNavigate();
  // { email, ready }: ready = the account is already active (no confirmation email on this site).
  const [done, setDone] = useState(null);
  const form = useApiForm(registerSchema, { fullName: '', email: '', phone: '', password: '', whatsappOptIn: false, branchId: '' });
  const [branches, setBranches] = useState([]);
  useEffect(() => {
    api('/branches/open').then((r) => setBranches(r.branches)).catch(() => setBranches([]));
  }, []);
  // ENH-12 (KAN-117): WhatsApp updates are offered only when the site has WhatsApp on.
  const [whatsapp, setWhatsapp] = useState(false);
  useEffect(() => {
    api('/channels').then((c) => setWhatsapp(Boolean(c.whatsapp))).catch(() => setWhatsapp(false));
  }, []);

  if (user) return <Navigate to={roleHome[user.role] ?? '/'} replace />;

  const onSubmit = form.submit(async (values) => {
    const { customer } = await api('/auth/register', {
      method: 'POST',
      body: { ...values, language: i18n.language, challengeToken: challenge.token },
    }).finally(challenge.reset);
    if (customer.status !== 'ACTIVE') {
      setDone({ email: values.email, ready: false });
      return;
    }
    try {
      const u = await login(values.email, values.password);
      navigate(roleHome[u.role] ?? '/', { replace: true });
    } catch {
      // The account exists (for example the login hit the rate limit): never show an error on a form that worked.
      setDone({ email: values.email, ready: true });
    }
  });

  if (done?.ready) {
    return (
      <AuthShell title={t('register.readyTitle')} subtitle={t('register.readySubtitle', { email: done.email })}>
        <Button to="/login" className="w-full">
          {t('login')}
        </Button>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title={t('register.checkEmailTitle')} subtitle={t('register.checkEmailSubtitle', { email: done.email })}>
        <div className="space-y-4">
          <Alert tone="success" title={t('register.almostReady')}>
            {t('register.confirmationInstructions')}
          </Alert>
          <p className="text-sm text-slate-600">
            {t('register.didNotGetEmail')}
          </p>
          <ResendConfirmation defaultEmail={done.email} />
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={t('register.title')}
      subtitle={t('register.subtitle')}
      footer={
        <>
          {t('register.alreadyHaveAccount')}{' '}
          <Link to="/login" className="font-semibold text-primary-700 hover:text-primary-900">
            {t('login')}
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError
          form={form}
          action={
            form.serverError?.status === 409 ? (
              <Link to="/login" className="font-semibold underline">
                {t('register.goToLogin')}
              </Link>
            ) : undefined
          }
        />
        <FormInput form={form} name="fullName" label={t('register.fullName')} autoComplete="name" required />
        <FormInput form={form} name="email" label={t('register.email')} type="email" autoComplete="email" required />
        <FormInput
          form={form}
          name="phone"
          label={t('register.phone')}
          type="tel"
          autoComplete="tel"
          placeholder="+961 70 123 456"
          required
        />
        <FormInput
          form={form}
          name="password"
          label={t('register.password')}
          type="password"
          autoComplete="new-password"
          hint={i18n.language === 'ar' ? t('passwordHint') : PASSWORD_HINT}
          revealable
          required
        />
        <Select
          label={t('register.branch')}
          required
          placeholder={t('register.branchPlaceholder')}
          hint={t('register.branchHint')}
          options={branches.map((b) => ({ value: String(b.id), label: `${b.name} (${b.city})` }))}
          error={localizeError(fieldError(form, 'branchId'), t)}
          {...form.register('branchId')}
        />
        {whatsapp && <Checkbox {...form.register('whatsappOptIn')} label={t('register.whatsappOptIn')} />}
        {challenge.widget}{' '}
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
          {t('createAccount')}
        </Button>
      </form>
    </AuthShell>
  );
}

