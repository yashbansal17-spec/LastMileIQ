import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { configured, getStoredToken, login, session, signOut } from '../src/auth.js';
import {
  assignOrder,
  createOrder,
  createRescheduleLink,
  getHealth,
  getNotificationsStatus,
  getOrder,
  getRescheduleOptions,
  getWeather,
  importOrders,
  listAgents,
  listOrders,
  planRoute,
  processNotifications,
  refreshWeather,
  simulateWeather,
  submitRescheduleAction,
} from '../src/api.js';

function createMockStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

test('vite config proxies /api to http://localhost:8000 on port 5173', () => {
  const raw = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8');
  assert.match(raw, /port:\s*5173/);
  assert.match(raw, /strictPort:\s*true/);
  assert.match(raw, /['"]\/api['"]\s*:/);
  assert.match(raw, /target:\s*['"]http:\/\/localhost:8000['"]/);
  assert.match(raw, /changeOrigin:\s*true/);
});

test('local auth requires no Cognito configuration and manages token lifecycle', async () => {
  assert.equal(configured, true);
  const storage = createMockStorage();
  globalThis.window = { localStorage: storage };

  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options });
    if (url === '/api/auth/login') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          token: 'local-jwt-token',
          user: { id: 'u1', username: 'owner-demo', role: 'owner', authMode: 'local' },
        }),
      };
    }
    if (url === '/api/auth/me') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          user: { id: 'u1', username: 'owner-demo', role: 'owner', authMode: 'local' },
        }),
      };
    }
    if (url === '/api/auth/logout') {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const loggedIn = await login('owner-demo', 'OwnerDemo!2026');
  assert.equal(loggedIn.username, 'owner-demo');
  assert.equal(getStoredToken(), 'local-jwt-token');

  const current = await session();
  assert.equal(current.role, 'owner');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer local-jwt-token');

  await signOut();
  assert.equal(getStoredToken(), null);
});

test('api client calls relative /api routes and formats row errors', async () => {
  const storage = createMockStorage();
  storage.setItem('lastmileiq_auth_token', 'tok-123');
  globalThis.window = { localStorage: storage };

  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url, options });
    if (url === '/api/health') {
      return { ok: true, status: 200, json: async () => ({ status: 'ok', mode: 'local' }) };
    }
    if (url === '/api/orders/import') {
      return {
        ok: false,
        status: 400,
        json: async () => ({
          error: 'CSV validation failed; no orders created',
          rows: [{ row: 2, error: 'lat must be a number between -90 and 90' }],
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ items: [], counts: { total: 0, delivered: 0 } }) };
  };

  const health = await getHealth();
  assert.equal(health.mode, 'local');

  await listOrders('2026-12-20');
  await createOrder({ name: 'A' }, 'idem-1');
  await getOrder('ord-1');
  await getWeather('2026-12-20', true);
  await refreshWeather('2026-12-20');
  await simulateWeather({ locationCell: '27.18,78.01', date: '2026-12-20', slotStart: '09:00', visibilityM: 150 });
  await createRescheduleLink('ord-1');
  await getRescheduleOptions('ord-1', 'tok-abc');
  await submitRescheduleAction('ord-1', { token: 'tok-abc', action: 'confirm' });
  await getNotificationsStatus(10);
  await processNotifications();
  await listAgents();
  await assignOrder('ord-1', 'agent-demo');
  await planRoute({ date: '2026-12-20', agentUsername: 'agent-demo' });

  assert.equal(requests[2].options.headers['Idempotency-Key'], 'idem-1');
  assert.deepEqual(
    requests.map((r) => r.url),
    [
      '/api/health',
      '/api/orders?date=2026-12-20',
      '/api/orders',
      '/api/orders/ord-1',
      '/api/weather?date=2026-12-20&refresh=true',
      '/api/weather/refresh?date=2026-12-20',
      '/api/simulate',
      '/api/orders/ord-1/reschedule-link',
      '/api/reschedule/ord-1?token=tok-abc',
      '/api/reschedule/ord-1',
      '/api/notifications?limit=10',
      '/api/notifications/process',
      '/api/agents',
      '/api/orders/ord-1/assign',
      '/api/routes/plan',
    ]
  );

  await assert.rejects(
    () => importOrders('bad', true),
    /CSV validation failed; no orders created\nRow 2: lat must be a number between -90 and 90/
  );
});
