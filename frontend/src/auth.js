const TOKEN_KEY = 'lastmileiq_auth_token';
const apiBase = (import.meta.env?.VITE_API_BASE || '/api').replace(/\/$/, '');

export const configured = true;

export function getStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Ignore storage quota or SSR errors.
  }
}

export async function session() {
  const token = getStoredToken();
  if (!token) return null;

  const res = await fetch(`${apiBase}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    setStoredToken(null);
    return null;
  }
  const data = await res.json();
  return { token, ...data.user };
}

export async function login(username, password) {
  const res = await fetch(`${apiBase}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Sign-in failed (${res.status})`);
  }
  setStoredToken(data.token);
  return { token: data.token, ...data.user };
}

export async function signOut() {
  const token = getStoredToken();
  setStoredToken(null);
  if (!token) return;
  try {
    await fetch(`${apiBase}/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Local token is already cleared; ignore network errors during logout.
  }
}
