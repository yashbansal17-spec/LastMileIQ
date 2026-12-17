import { session } from './auth';
const base = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
async function request(path, options = {}) {
  const user = await session();
  if (!user) throw new Error('Please sign in again.');
  const res = await fetch(base + path, {
    ...options, headers: { Authorization: 'Bearer ' + user.token, 'Content-Type': 'application/json', ...options.headers }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error([data.error || data.message || `Request failed (${res.status})`,
    ...(data.rows || []).map(row => `Row ${row.row}: ${row.error}`)].join('\n'));
  return data;
}
export const listOrders = day => request('/orders?date=' + encodeURIComponent(day));
export const getOrder = id => request('/orders/' + encodeURIComponent(id));
export const createOrder = payload => request('/orders', { method: 'POST', body: JSON.stringify(payload) });
export const importOrders = (csv, sample) => request('/orders/import', { method: 'POST', body: JSON.stringify({ csv, sample }) });
