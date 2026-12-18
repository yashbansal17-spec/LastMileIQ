import { getStoredToken, setStoredToken } from './auth.js';

const base = (import.meta.env?.VITE_API_BASE || '/api').replace(/\/$/, '');

async function request(path, options = {}, { auth = true } = {}) {
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (auth) {
    const token = getStoredToken();
    if (!token) throw new Error('Please sign in again.');
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(base + path, { ...options, headers });
  const data = await res.json().catch(() => ({}));

  if (res.status === 401 && auth) {
    setStoredToken(null);
  }
  if (!res.ok) {
    throw new Error(
      [
        data.error || data.message || `Request failed (${res.status})`,
        ...(data.rows || []).map((row) => `Row ${row.row}: ${row.error}`),
      ].join('\n')
    );
  }
  return data;
}

export const getHealth = () => request('/health', {}, { auth: false });
export const listOrders = (day) => request('/orders?date=' + encodeURIComponent(day));
export const getOrder = (id) => request('/orders/' + encodeURIComponent(id));
export const createOrder = (payload) =>
  request('/orders', { method: 'POST', body: JSON.stringify(payload) });
export const importOrders = (csv, sample) =>
  request('/orders/import', { method: 'POST', body: JSON.stringify({ csv, sample }) });
export const getWeather = (day, refresh = false) =>
  request(
    `/weather?date=${encodeURIComponent(day)}${refresh ? '&refresh=true' : ''}`
  );
export const refreshWeather = (day) =>
  request(`/weather/refresh?date=${encodeURIComponent(day)}`, { method: 'POST' });
export const simulateWeather = (payload) =>
  request('/simulate', { method: 'POST', body: JSON.stringify(payload) });
export const createRescheduleLink = (orderId) =>
  request(`/orders/${encodeURIComponent(orderId)}/reschedule-link`, { method: 'POST' });
export const getRescheduleOptions = (orderId, token) =>
  request(`/reschedule/${encodeURIComponent(orderId)}?token=${encodeURIComponent(token)}`, {}, { auth: false });
export const submitRescheduleAction = (orderId, payload) =>
  request(`/reschedule/${encodeURIComponent(orderId)}`, { method: 'POST', body: JSON.stringify(payload) }, { auth: false });
