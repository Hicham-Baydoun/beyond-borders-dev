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

export default function Register() {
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
    const { customer } = await api('/auth/register', { method: 'POST', body: { ...values, challengeToken: challenge.token } }).finally(challenge.reset);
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
      <AuthShell title="Your account is ready" subtitle={`Log in with ${done.email} and the password you just chose.`}>
        <Button to="/login" className="w-full">Log in</Button>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title="Check your email" subtitle={`We sent a confirmation link to ${done.email}.`}>
        <div className="space-y-4">
          <Alert tone="success" title="Your account is almost ready">
            Open the link in the email to activate your account. It is valid for 24 hours and works once.
          </Alert>
          <p className="text-sm text-slate-600">Didn&apos;t get the email? Check your spam folder, or send a new link.</p>
          <ResendConfirmation defaultEmail={done.email} />
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Save your travelers and follow your bookings in one place."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-primary-700 hover:text-primary-900">Log in</Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError
          form={form}
          action={form.serverError?.status === 409 ? <Link to="/login" className="font-semibold underline">Go to login</Link> : undefined}
        />
        <FormInput form={form} name="fullName" label="Full name" autoComplete="name" required />
        <FormInput form={form} name="email" label="Email" type="email" autoComplete="email" required />
        <FormInput form={form} name="phone" label="Phone" type="tel" autoComplete="tel" placeholder="+961 70 123 456" required />
        <FormInput form={form} name="password" label="Password" type="password" autoComplete="new-password" hint={PASSWORD_HINT} revealable required />
        <Select
          label="Your branch"
          required
          placeholder="Choose the branch nearest to you"
          hint="Its team can see your account and help you with your bookings."
          options={branches.map((b) => ({ value: String(b.id), label: `${b.name} (${b.city})` }))}
          error={fieldError(form, 'branchId')}
          {...form.register('branchId')}
        />
        {whatsapp && (
          <Checkbox
            {...form.register('whatsappOptIn')}
            label="Also send my booking confirmations, payment links, reminders and new travel documents to this number on WhatsApp."
          />
        )}
        {challenge.widget}        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Create account</Button>
      </form>
    </AuthShell>
  );
}
