import { useEffect, useState } from 'react';
import { getHealth } from './api';
import { login, session, signOut } from './auth';
import Dashboard from './pages/Dashboard';
import Reschedule from './pages/Reschedule';

export default function App() {
  const pathMatch = typeof window !== 'undefined' ? window.location.pathname.match(/^\/reschedule\/([^/]+)$/) : null;
  if (pathMatch) {
    const params = new URLSearchParams(window.location.search);
    return <Reschedule orderId={decodeURIComponent(pathMatch[1])} token={params.get('token') || ''} />;
  }
  const [user, setUser] = useState(null);
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.allSettled([session(), getHealth()])
      .then(([sessionRes, healthRes]) => {
        setUser(sessionRes.status === 'fulfilled' ? sessionRes.value : null);
        if (healthRes.status === 'fulfilled') setHealth(healthRes.value);
      })
      .finally(() => setLoading(false));
  }, []);

  async function submit(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    const form = new FormData(e.currentTarget);
    try {
      setUser(await login(form.get('username').trim(), form.get('password')));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    try {
      await signOut();
      setUser(null);
    } catch (err) {
      setError(err.message);
    }
  }

  if (!user) {
    return (
      <main className="login">
        <form className="panel" onSubmit={submit}>
          <div className="brand">LastMileIQ</div>
          <h1>Delivery operations</h1>
          <p>Sign in to your local workspace.</p>
          <label>
            Username
            <input name="username" autoComplete="username" placeholder="owner-demo or agent-demo" required />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          <button disabled={loading}>{loading ? 'Please wait…' : 'Sign in'}</button>
          <p className="hint">
            Mode: {health ? `${health.mode} (${health.adapters?.storage?.backend || 'sqlite'})` : 'local'} · Demo accounts: <code>owner-demo</code> / <code>agent-demo</code>
          </p>
        </form>
      </main>
    );
  }

  return (
    <>
      <header>
        <div className="brand-wrap">
          <span className="brand">LastMileIQ</span>
          {health && (
            <span className="mode-badge">
              {health.mode} · {health.adapters?.storage?.backend}
            </span>
          )}
        </div>
        <div className="user">
          <span>
            {user.role} · {user.username}
          </span>
          <button className="secondary" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {user.role === 'owner' ? (
        <Dashboard health={health} />
      ) : (
        <main>
          <section className="panel">
            <h1>{user.role === 'agent' ? 'Agent workspace' : 'Access not assigned'}</h1>
            <p>
              {user.role === 'agent'
                ? 'Agent login is working. Delivery actions and offline sync are scheduled for Phase 4.'
                : 'Ask the administrator to assign an owner or agent role.'}
            </p>
          </section>
        </main>
      )}
    </>
  );
}
