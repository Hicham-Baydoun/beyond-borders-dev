// Login for customers and staff (FR-ACC-03). After login each role lands on its own area.
// Built with the shared form pattern (KAN-83): same schema as the server, errors under the right field.
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { loginSchema } from '@bb/shared';
import { roleHome, useAuth } from '../../lib/auth.jsx';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Button, Input } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import AuthShell, { safeNext } from './AuthShell.jsx';
import ResendConfirmation from './ResendConfirmation.jsx';

export default function Login() {
  const { user, login, setUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const expired = params.get('expired') === '1';
  const ended = params.get('ended') === '1';
  const toBook = params.get('reason') === 'book'; // sent by /book/:id (FR-BKG-01)
  const toSave = params.get('reason') === 'save'; // the saved-trip heart (ENH-08)
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [unconfirmedEmail, setUnconfirmedEmail] = useState(null);

  const form = useApiForm(loginSchema, { email: '', password: '' });

  if (user) return <Navigate to={next ?? roleHome[user.role] ?? '/'} replace />;

  const onSubmit = form.submit(async ({ email, password }) => {
    try {
      const u = await login(email, password);
      if (u.challenge) { setChallenge(u.challenge); return; }
      navigate(next ?? roleHome[u.role] ?? '/', { replace: true });
    } catch (err) {
      if (err.details?.code === 'UNCONFIRMED') {
        setUnconfirmedEmail(email);
        return;
      }
      throw err;
    }
  });

  const finish = u => { setUser(u); navigate(next ?? roleHome[u.role] ?? '/', { replace: true }); };
  if (recovery) return <AuthShell title="Save your recovery codes" subtitle="Keep these codes in a safe place. Each can be used once.">
    <ul>{recovery.recoveryCodes.map(value => <li className="font-mono" key={value}>{value}</li>)}</ul>
    <Button onClick={() => finish(recovery.user)}>I saved my codes</Button></AuthShell>;
  if (challenge) return <AuthShell title="Two-step sign-in" subtitle={challenge.setup ? 'Scan the QR code with your authenticator, then enter the current code.' : 'Enter the current code from your authenticator or a recovery code.'}>
    {challenge.setup && <div><img src={challenge.qr} alt="Authenticator setup QR code" /><p>Manual setup key</p><code className="break-all">{challenge.secret}</code></div>}
    <form className="space-y-3" onSubmit={async e => {
      e.preventDefault(); setVerifying(true); setCodeError('');
      try {
        const r = await api('/auth/two-step', { method: 'POST', body: { code } });
        if (r.recoveryCodes.length) setRecovery(r); else finish(r.user);
      } catch (err) { setCodeError(err.message); setCode(''); }
      finally { setVerifying(false); }
    }}>
      <Input label="Verification code" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} required />
      {codeError && <p role="alert">{codeError}</p>}
      <Button type="submit" disabled={verifying}>Verify code</Button>
      <Button variant="secondary" onClick={() => { setChallenge(null); setCode(''); }}>Back to login</Button>
    </form></AuthShell>;
  return (
    <AuthShell
      title="Welcome back"
      subtitle="Log in to see your bookings and travelers."
      footer={
        <>
          New to Beyond Borders?{' '}
          <Link to="/register" className="font-semibold text-primary-700 hover:text-primary-900">Create an account</Link>
        </>
      }
    >
      {unconfirmedEmail ? (
        <div className="space-y-4">
          <Alert tone="warning" title="Confirm your email first">
            We sent you a confirmation link when you registered. Didn&apos;t get it? Send a new one.
          </Alert>
          <ResendConfirmation defaultEmail={unconfirmedEmail} />
          <Button variant="ghost" className="w-full" onClick={() => setUnconfirmedEmail(null)}>Back to login</Button>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {toBook && !form.serverError && (
            <Alert tone="info" title="Please log in to book this trip.">
              You will come back to the same departure. No account yet? Create one in a minute.
            </Alert>
          )}
          {toSave && !form.serverError && (
            <Alert tone="info" title="Log in to save this trip.">
              You will come back to the same page. Saved trips can email you about new dates and price drops.
            </Alert>
          )}
          {expired && !form.serverError && (
            <Alert tone="info" title="Your session ended">
              You were logged out after 30 minutes without activity. Log in again to continue.
            </Alert>
          )}
          {ended && !form.serverError && (
            <Alert tone="info" title="Your session ended">
              Your account details changed (for example, your password was reset). Log in again to continue.
            </Alert>
          )}
          <FormError form={form} />
          <FormInput form={form} name="email" label="Email" type="email" autoComplete="email" required />
          <FormInput form={form} name="password" label="Password" type="password" autoComplete="current-password" revealable required />
          <p className="-mt-1 text-right text-sm">
            <Link to="/forgot-password" className="font-semibold text-primary-700 hover:text-primary-900">Forgot password?</Link>
          </p>
          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Log in</Button>
        </form>
      )}
    </AuthShell>
  );
}
