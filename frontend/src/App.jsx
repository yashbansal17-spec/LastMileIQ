import { useEffect, useState } from 'react';
import { configured, login, session, signOut } from './auth';
import Dashboard from './pages/Dashboard';

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => { session().then(setUser).catch(() => setUser(null)).finally(() => setLoading(false)); }, []);
  async function submit(e) {
    e.preventDefault(); setLoading(true); setError('');
    const form = new FormData(e.currentTarget);
    try { setUser(await login(form.get('username').trim(), form.get('password'))); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }
  async function logout() { try { await signOut(); setUser(null); } catch (err) { setError(err.message); } }
  if (!configured) return <main className="login"><h1>LastMileIQ</h1><p>Set the three values in frontend/.env.local, then restart Vite.</p></main>;
  if (!user) return <main className="login"><form className="panel" onSubmit={submit}>
    <div className="brand">LastMileIQ</div><h1>Delivery operations</h1><p>Sign in to your workspace.</p>
    <label>Username<input name="username" autoComplete="username" required /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    {error && <div role="alert" className="error">{error}</div>}
    <button disabled={loading}>{loading ? 'Please wait…' : 'Sign in'}</button>
  </form></main>;
  return <><header><div className="brand">LastMileIQ</div><div className="user"><span>{user.role} · {user.username}</span><button className="secondary" onClick={logout}>Sign out</button></div></header>
    {error && <div role="alert" className="error">{error}</div>}
    {user.role === 'owner' ? <Dashboard /> : <main><section className="panel"><h1>{user.role === 'agent' ? 'Agent workspace' : 'Access not assigned'}</h1>
      <p>{user.role === 'agent' ? 'Agent login is working. Delivery actions and offline sync are scheduled for Phase 4.' : 'Ask the administrator to assign a Cognito group.'}</p></section></main>}
  </>;
}
