import { useEffect, useState } from 'react';
import { AuthRequestError, signOut } from '../ApiRequests/internal/auth';
import type { DashboardSession } from '../Models/AccountAccess';
import { loadDashboardSession } from '../utility/accountAccess';
import { Dashboard } from './Dashboard';
import { SignIn } from './SignIn';

export function AdminApp() {
  const [session, setSession] = useState<DashboardSession | null>(null);
  const [notice, setNotice] = useState('');
  const token = session?.token;
  const expiresAt = session?.expiresAt;

  useEffect(() => {
    if (!token || !expiresAt) return;
    let active = true;
    let checking = false;

    function endSession(message: string) {
      if (!active) return;
      active = false;
      setSession(null);
      setNotice(message);
    }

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

  return session ? <Dashboard session={session} onSignOut={() => {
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
