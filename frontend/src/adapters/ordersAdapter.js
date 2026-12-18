import { appConfig } from '../config';
import {
  clearStoredAuth,
  getStoredToken,
  login,
  registerAuthDataSourceCallback,
  session,
  signOut,
} from './authAdapter';
import {
  FallbackHttpError,
  createOrderFallback,
  generateRescheduleLinkFallback,
  getOrderFallback,
  getReschedulePortalFallback,
  getWeatherFallback,
  importOrdersFallback,
  listAgentOrdersFallback,
  listNotificationsFallback,
  listOrdersFallback,
  planRouteFallback,
  replayDlqFallback,
  resetFallbackStore,
  simulateFogFallback,
  submitRescheduleFallback,
  syncAgentEventsFallback,
  triggerDemoFailureFallback,
} from './localFallbackStore';

export class ApiError extends Error {
  constructor(message, status = 500, rows = [], code = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.rows = rows;
    this.code = code;
  }
}

let currentSource = 'api'; // 'api' | 'fallback'
const listeners = new Set();

function setDataSource(nextSource) {
  if (currentSource !== nextSource) {
    currentSource = nextSource;
    listeners.forEach((fn) => fn(currentSource));
  }
}

registerAuthDataSourceCallback(setDataSource);

export function getDataSource() {
  return currentSource;
}

export function subscribeDataSource(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function classifyRescheduleErrorCode(status, message, explicitCode) {
  if (explicitCode) return explicitCode;
  const msg = String(message || '').toLowerCase();
  if (status === 410 || msg.includes('expired')) return 'expired';
  if (status === 401 || status === 403 || status === 404 || msg.includes('invalid') || msg.includes('used')) {
    return 'invalid';
  }
  if (status === 409 && (msg.includes('full') || msg.includes('capacity'))) return 'full_slot';
  if (status === 409) return 'conflict';
  if (status === 400) return 'validation';
  return 'error';
}

function formatErrorPayload(data, status, fallbackCode = null) {
  const baseMsg = data?.error || data?.detail || data?.message || `Request failed (${status})`;
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const fullMessage = [baseMsg, ...rows.map((row) => `Row ${row.row}: ${row.error}`)].join('\n');
  const code = fallbackCode || data?.code || null;
  return new ApiError(fullMessage, status, rows, code);
}

function isProxyOrNetworkFailure(res, contentType) {
  return (res.status === 502 || res.status === 503 || res.status === 504) && !contentType.includes('application/json');
}

export function normalizeOrdersResponse(data) {
  const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  const countsObj = data?.counts || {};
  return {
    items,
    riskProvider: data?.riskProvider || data?.provider || data?.riskEngine || null,
    counts: {
      total: countsObj.total ?? items.length,
      pending: countsObj.pending ?? items.filter((x) => x.status === 'pending').length,
      delivered: countsObj.delivered ?? items.filter((x) => x.status === 'delivered').length,
      failed: countsObj.failed ?? items.filter((x) => x.status === 'failed').length,
      rescheduled:
        countsObj.rescheduled ??
        items.filter((x) => Boolean(x.rescheduledAt) || x.status === 'rescheduled').length,
    },
  };
}

export function normalizeWeatherResponse(data) {
  const forecasts = Array.isArray(data?.forecasts)
    ? data.forecasts
    : Array.isArray(data?.items)
      ? data.items
      : [];
  const primary = forecasts[0] || {};
  return {
    date: data?.date || null,
    riskProvider: data?.riskProvider || data?.provider || data?.engine || null,
    lambdaFunctionName: data?.lambdaFunctionName || data?.functionName || null,
    source: data?.source || primary.source || 'missing',
    visibilityM: data?.visibilityM ?? primary.visibilityM ?? null,
    fetchedAt: data?.fetchedAt ?? primary.fetchedAt ?? null,
    isStale: Boolean(data?.isStale ?? primary.isStale),
    forecasts,
    activeOverrides: Array.isArray(data?.activeOverrides) ? data.activeOverrides : [],
  };
}

export function normalizeNotificationsResponse(data) {
  const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  const rawDlq = data?.dlqMetrics || data?.dlq || null;
  const dlqMetrics =
    rawDlq && typeof rawDlq === 'object'
      ? {
          dlqName: rawDlq.dlqName || rawDlq.queueName || null,
          approximateNumberOfMessages:
            rawDlq.approximateNumberOfMessages ?? rawDlq.dlqCount ?? rawDlq.messageCount ?? null,
          approximateNumberOfMessagesNotVisible:
            rawDlq.approximateNumberOfMessagesNotVisible ?? rawDlq.inFlightCount ?? null,
          mainQueueDepth: rawDlq.mainQueueDepth ?? rawDlq.queueDepth ?? null,
          alarmState: rawDlq.alarmState || null,
          alarmName: rawDlq.alarmName || null,
          source: rawDlq.source || null,
        }
      : null;

  return {
    provider: data?.provider || data?.notificationProvider || null,
    queueName: data?.queueName || null,
    snsTopicName: data?.snsTopicName || null,
    dlqMetrics,
    items,
  };
}

export function normalizeRouteResponse(data) {
  const stops = Array.isArray(data?.stops)
    ? data.stops
    : Array.isArray(data?.orderedStops)
      ? data.orderedStops
      : [];

  return {
    date: data?.date || null,
    agentId: data?.agentId || null,
    depot: data?.depot || null,
    stops,
    distanceKm: Number(data?.distanceKm ?? data?.totalDistanceKm ?? 0),
    estimatedMinutes:
      data?.estimatedMinutes !== undefined && data?.estimatedMinutes !== null
        ? Number(data.estimatedMinutes)
        : null,
    source: data?.source || null,
    distanceProvider: data?.distanceProvider || data?.provider || null,
    isRoadRoute: typeof data?.isRoadRoute === 'boolean' ? data.isRoadRoute : null,
    routeGeometry: Array.isArray(data?.routeGeometry) ? data.routeGeometry : null,
    warnings: Array.isArray(data?.warnings) ? data.warnings : [],
  };
}

export function createOrdersAdapter(getSessionFn) {
  async function requestApi(path, options = {}, { publicRequest = false } = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers,
    };

    if (!publicRequest) {
      const token = getStoredToken();
      const user = token ? { token } : await getSessionFn();
      if (!user?.token) throw new ApiError('Please sign in again.', 401);
      headers.Authorization = `Bearer ${user.token}`;
    }

    let res;
    try {
      res = await fetch(`${appConfig.apiBase}${path}`, {
        ...options,
        headers,
      });
    } catch {
      throw new TypeError('BACKEND_UNREACHABLE');
    }

    const contentType = res.headers.get('content-type') || '';
    if (isProxyOrNetworkFailure(res, contentType)) {
      throw new TypeError('BACKEND_UNREACHABLE');
    }

    const data = await res.json().catch(() => ({}));
    if (!publicRequest && res.status === 401) {
      clearStoredAuth();
    }
    if (!res.ok) {
      throw formatErrorPayload(data, res.status);
    }

    setDataSource('api');
    return data;
  }

  async function withFallback(apiCall, fallbackCall, { ownerOnly = true, publicRequest = false } = {}) {
    try {
      return await apiCall();
    } catch (err) {
      const unreachable = err instanceof TypeError && err.message === 'BACKEND_UNREACHABLE';
      if (!unreachable || appConfig.dataMode !== 'hybrid') {
        if (unreachable) {
          throw new ApiError('FastAPI backend at http://localhost:8000 is unreachable.', 503);
        }
        throw err;
      }

      let user = null;
      if (!publicRequest) {
        user = await getSessionFn();
        if (!user) throw new ApiError('Please sign in again.', 401);
        if (ownerOnly && user.role !== 'owner') {
          throw new ApiError('Owner access required', 403);
        }
      }

      setDataSource('fallback');
      try {
        return await fallbackCall(user);
      } catch (fbErr) {
        if (fbErr instanceof FallbackHttpError) {
          throw formatErrorPayload({ error: fbErr.message, rows: fbErr.rows }, fbErr.status, fbErr.code);
        }
        throw fbErr;
      }
    }
  }

  return {
    listOrders: async (day, options = {}) => {
      const raw = await withFallback(
        () => requestApi(`/orders?date=${encodeURIComponent(day)}`),
        () => listOrdersFallback(day),
        { ownerOnly: options.ownerOnly ?? false },
      );
      return normalizeOrdersResponse(raw);
    },
    getOrder: (id) =>
      withFallback(
        () => requestApi(`/orders/${encodeURIComponent(id)}`),
        () => getOrderFallback(id),
        { ownerOnly: false },
      ),
    createOrder: (payload, idempotencyKey) => {
      const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
      return withFallback(
        () => requestApi('/orders', { method: 'POST', headers, body: JSON.stringify(payload) }),
        (user) => createOrderFallback(payload, user.username, idempotencyKey),
      );
    },
    importOrders: (csv, sample, idempotencyKey) => {
      const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
      return withFallback(
        () =>
          requestApi('/orders/import', {
            method: 'POST',
            headers,
            body: JSON.stringify({ csv, sample }),
          }),
        (user) => importOrdersFallback(csv, sample, user.username, idempotencyKey),
      );
    },
    getWeather: async ({ date, locationCell, hour } = {}) => {
      const params = new URLSearchParams();
      if (date) params.set('date', date);
      if (locationCell && locationCell !== 'ALL') params.set('locationCell', locationCell);
      if (hour && hour !== 'ALL') params.set('hour', hour);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const raw = await withFallback(
        () => requestApi(`/weather${qs}`),
        () => getWeatherFallback({ date, locationCell, hour }),
      );
      return normalizeWeatherResponse(raw);
    },
    simulateFog: ({ date, locationCell, hour, visibilityM, clear = false } = {}) => {
      const body = {
        ...(date ? { date } : {}),
        ...(locationCell && locationCell !== 'ALL' ? { locationCell } : {}),
        ...(hour && hour !== 'ALL' ? { hour } : {}),
        ...(clear ? { clear: true } : { visibilityM: Number(visibilityM), clear: false }),
      };
      return withFallback(
        () => requestApi('/simulate', { method: 'POST', body: JSON.stringify(body) }),
        () => simulateFogFallback({ date, locationCell, hour, visibilityM, clear }),
      );
    },
    generateRescheduleLink: (orderId) =>
      withFallback(
        () => requestApi(`/orders/${encodeURIComponent(orderId)}/reschedule-link`, { method: 'POST', body: '{}' }),
        () => generateRescheduleLinkFallback(orderId),
      ),
    getReschedulePortal: (orderId, token) =>
      withFallback(
        () =>
          requestApi(
            `/reschedule/${encodeURIComponent(orderId)}?token=${encodeURIComponent(token)}`,
            { method: 'GET' },
            { publicRequest: true },
          ),
        () => getReschedulePortalFallback(orderId, token),
        { publicRequest: true },
      ),
    submitReschedule: (orderId, payload) =>
      withFallback(
        () =>
          requestApi(
            `/reschedule/${encodeURIComponent(orderId)}`,
            { method: 'POST', body: JSON.stringify(payload) },
            { publicRequest: true },
          ),
        () => submitRescheduleFallback(orderId, payload),
        { publicRequest: true },
      ),
    listAgentOrders: async (day) => {
      const raw = await withFallback(
        () => requestApi(`/agent/orders?date=${encodeURIComponent(day)}`),
        (user) => listAgentOrdersFallback(day, user.username),
        { ownerOnly: false },
      );
      return normalizeOrdersResponse(raw);
    },
    syncAgentEvents: (events) => {
      // Never silently fall back to mock store if orders came from the live backend:
      // surface network errors so queued IndexedDB events remain safe to retry with the same eventId.
      if (currentSource === 'api') {
        return requestApi('/sync', { method: 'POST', body: JSON.stringify({ events }) }).catch((err) => {
          if (err instanceof TypeError && err.message === 'BACKEND_UNREACHABLE') {
            throw new ApiError('Server unreachable during sync; queued events preserved for retry.', 503);
          }
          throw err;
        });
      }
      return withFallback(
        () => requestApi('/sync', { method: 'POST', body: JSON.stringify({ events }) }),
        (user) => syncAgentEventsFallback(events, user.username),
        { ownerOnly: false },
      );
    },
    listNotifications: async ({ date } = {}) => {
      const qs = date ? `?date=${encodeURIComponent(date)}` : '';
      const raw = await withFallback(
        () => requestApi(`/notifications${qs}`),
        () => listNotificationsFallback({ date }),
      );
      return normalizeNotificationsResponse(raw);
    },
    triggerDemoNotificationFailure: ({ date, orderId } = {}) =>
      withFallback(
        () =>
          requestApi('/notifications/test-failure', {
            method: 'POST',
            body: JSON.stringify({ ...(date ? { date } : {}), ...(orderId ? { orderId } : {}) }),
          }),
        () => triggerDemoFailureFallback({ date, orderId }),
      ),
    replayDlqNotifications: ({ date } = {}) =>
      withFallback(
        () =>
          requestApi('/notifications/replay-dlq', {
            method: 'POST',
            body: JSON.stringify({ ...(date ? { date } : {}) }),
          }),
        () => replayDlqFallback({ date }),
      ),
    planRoute: async ({ date, agentId } = {}) => {
      const raw = await withFallback(
        () =>
          requestApi('/routes/plan', {
            method: 'POST',
            body: JSON.stringify({ date, ...(agentId ? { agentId } : {}) }),
          }),
        () => planRouteFallback({ date, agentId }),
      );
      return normalizeRouteResponse(raw);
    },
    probeBackend: async () => {
      try {
        const token = getStoredToken();
        const res = await fetch(`${appConfig.apiBase}/auth/me`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const contentType = res.headers.get('content-type') || '';
        if (!isProxyOrNetworkFailure(res, contentType) && res.status !== 404) {
          setDataSource('api');
          return true;
        }
      } catch {
        // Backend still offline
      }
      return false;
    },
    resetLocalFallback: (options) => {
      resetFallbackStore(options);
    },
  };
}

export const defaultOrdersAdapter = createOrdersAdapter(() => session());
export { login, signOut, session };
