/** Owns the authenticated application session and controls the sign-in and dashboard views. */
import { useCallback, useEffect, useState } from 'react';
import { AuthRequestError, signOut } from '../ApiRequests/internal/auth';
import type { DashboardSession } from '../Models/AccountAccess';
import { loadDashboardSession } from '../utility/accountAccess';
import { Dashboard } from './Dashboard';
import { SignIn } from './SignIn';

/** Renders the sign-in page or dashboard while monitoring session expiry and permission changes. */
export function AdminApp() {
  const [session, setSession] = useState<DashboardSession | null>(null);
  const [notice, setNotice] = useState('');
  const token = session?.token;
  const expiresAt = session?.expiresAt;
  const onSessionRevoked = useCallback((message: string) => {
    setSession(null);
    setNotice(message);
  }, []);

  useEffect(() => {
    if (!token || !expiresAt) return;
    let active = true;
    let checking = false;

    /** Clears the current session once and displays the supplied sign-in notice. */
    function endSession(message: string) {
      if (!active) return;
      active = false;
      setSession(null);
      setNotice(message);
    }

    /** Revalidates session permissions and ends the session when access is revoked. */
    async function refreshAccess() {
      if (checking || !token || !expiresAt || !active) return;
      checking = true;
      try {
        const updated = await loadDashboardSession(token, expiresAt);
        if (active) setSession(current => current?.token === token ? updated : current);
      } catch (error) {
        if (active && error instanceof AuthRequestError && (error.status === 401 || error.status === 403)) {
          endSession('Your dashboard access has changed. Sign in again.');
        }
      } finally {
        checking = false;
      }
    }

    const expiry = window.setTimeout(() => endSession('Your session expired. Sign in again.'), Math.max(0, expiresAt - Date.now()));
    const refresh = window.setInterval(() => void refreshAccess(), 30_000);
    window.addEventListener('focus', refreshAccess);
    return () => {
      active = false;
      window.clearTimeout(expiry);
      window.clearInterval(refresh);
      window.removeEventListener('focus', refreshAccess);
    };
  }, [token, expiresAt]);

  return session ? <Dashboard session={session} onSessionRevoked={onSessionRevoked} onSignOut={() => {
    const token = session.token;
    setSession(null);
    setNotice('Signing out…');
    void signOut(token).then(() => {
      setNotice('You signed out.');
    }).catch(error => {
      setNotice(error instanceof AuthRequestError && error.status === 401
        ? 'You signed out.'
        : 'You signed out of this browser. Server sign-out could not be confirmed.');
    });
  }} /> : <SignIn notice={notice} onSignIn={setSession} />;
}
