/** Handles the phone-based OTP sign-in workflow and dashboard session creation. */
import { useState, type FormEvent } from 'react';
import { requestOtp, verifyOtp } from '../ApiRequests/internal/auth';
import type { DashboardSession } from '../Models/AccountAccess';
import { getAuthErrorMessage, loadDashboardSession } from '../utility/accountAccess';

interface SignInProps {
  notice: string;
  onSignIn: (session: DashboardSession) => void;
}

/** Displays the two-stage phone and OTP sign-in form. */
export function SignIn({ notice, onSignIn }: SignInProps) {
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState<{ phone: string; previewCode: string } | null>(null);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /** Requests an OTP or verifies the submitted code and loads the authenticated dashboard session. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (!challenge && !/^\+[1-9][0-9]{7,14}$/.test(phone.trim())) {
      setError('Enter a phone number with its country code, starting with +.');
      return;
    }
    setBusy(true);
    try {
      if (!challenge) {
        const submittedPhone = phone.trim();
        const result = await requestOtp(submittedPhone);
        setChallenge({ phone: submittedPhone, previewCode: result.otp });
        return;
      }
      const result = await verifyOtp(challenge.phone, otp);
      const session = await loadDashboardSession(result.accessToken, Date.now() + result.expiresIn * 1_000);
      onSignIn(session);
    } catch (failure) {
      setError(getAuthErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="signin-shell">
      <div className="signin-card">
        <header className="signin-brand">
          <span className="brand-mark" aria-hidden="true">EV</span>
          <div><strong>EV Ferry</strong><span>Admin dashboard</span></div>
        </header>
        <section className="signin-content" aria-labelledby="signin-title">
          <h1 id="signin-title">{challenge ? 'Verify your code' : 'Sign in'}</h1>
          <p className="muted">{challenge ? `Enter the six-digit code for ${challenge.phone}.` : 'Enter your work phone number to request a sign-in code.'}</p>
          {notice && <p className="form-notice" role="status">{notice}</p>}
          {challenge && <p className="form-notice" role="status">Development preview code <strong>{challenge.previewCode}</strong>. It expires after five minutes.</p>}
          <form onSubmit={submit} aria-busy={busy}>
            {challenge ? (
              <label htmlFor="signin-otp">Verification code
                <input key="otp" id="signin-otp" autoFocus inputMode="numeric" autoComplete="one-time-code"
                  value={otp} onChange={(event) => setOtp(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                  required pattern="[0-9]{6}" maxLength={6} disabled={busy} />
              </label>
            ) : (
              <label htmlFor="signin-phone">Phone number
                <input key="phone" id="signin-phone" type="tel" autoComplete="tel" placeholder="+12025550110"
                  value={phone} onChange={(event) => setPhone(event.target.value)} required disabled={busy} />
              </label>
            )}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" disabled={busy || (challenge !== null && otp.length !== 6)}>
              {challenge ? (busy ? 'Verifying…' : 'Verify and sign in') : (busy ? 'Requesting…' : 'Request code')}
            </button>
            {challenge && <button type="button" className="text-button" disabled={busy} onClick={() => {
              setChallenge(null);
              setOtp('');
              setError('');
            }}>Use a different number or request a new code</button>}
          </form>
        </section>
      </div>
    </main>
  );
}
