import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  assignOrder,
  createOrder,
  createRescheduleLink,
  getOrder,
  getWeather,
  importOrders,
  listOrders,
  refreshWeather,
  simulateWeather,
} from '../api';
import { todayIST } from '../adapters/localFallbackStore';
import NotificationReliabilityPanel from '../components/NotificationReliabilityPanel';
import OrderDetailModal from '../components/OrderDetailModal';
import OrderForm from '../components/OrderForm';
import RoutePlanningPanel from '../components/RoutePlanningPanel';
import WeatherIntelligencePanel from '../components/WeatherIntelligencePanel';
import { IdempotencyKeyTracker } from '../utils/idempotency';
import {
  classifyForecastState,
  computeRiskCounts,
  extractLocationCellsAndHours,
  formatVisibility,
  normalizeRiskLevel,
} from '../utils/weatherFormat';

const SAMPLE_DATE = '2026-12-20';
const STATUS_FILTERS = ['all', 'pending', 'delivered', 'failed'];
const RISK_FILTERS = ['all', 'high', 'medium', 'low', 'unknown'];

export default function Dashboard({ activeTab = 'overview', dataSource = 'api' }) {
  const [day, setDay] = useState(todayIST);
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ total: 0, delivered: 0, highRisk: 0 });
  const [forecasts, setForecasts] = useState([]);
  const [riskProvider, setRiskProvider] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [simCell, setSimCell] = useState('27.18,78.01');
  const [simSlot, setSimSlot] = useState('09:00');
  const [simVisibility, setSimVisibility] = useState(150);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [sample, setSample] = useState(true);
  const [file, setFile] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  // Held strictly in React memory (never persisted to storage or logged).
  const [generatedLink, setGeneratedLink] = useState(null);
  const [notificationsData, setNotificationsData] = useState(null);
  const [loadingNotifications, setLoadingNotifications] = useState(false);
  const [routeAgentId, setRouteAgentId] = useState('agent-demo');
  const [routeData, setRouteData] = useState(null);
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [routeError, setRouteError] = useState('');
  const [csvImportResult, setCsvImportResult] = useState(null);
  const [csvRetryHint, setCsvRetryHint] = useState('');

  const sequence = useRef(0);

  const availableCells = useMemo(() => {
    const set = new Set(items.map((o) => toCell(o.lat, o.lng)));
    if (set.size === 0) set.add('27.18,78.01');
    return Array.from(set).sort();
  }, [items]);

  const availableSlots = useMemo(() => {
    const set = new Set(items.map((o) => o.slotStart));
    ['09:00', '12:00', '15:00'].forEach((s) => set.add(s));
    return Array.from(set).sort();
  }, [items]);

  useEffect(() => {
    if (availableCells.length && !availableCells.includes(simCell)) {
      setSimCell(availableCells[0]);
    }
  }, [availableCells, simCell]);

  async function refresh(date = day) {
    const id = ++sequence.current;
    const rId = ++routeSequence.current;
    setLoadingList(true);
    setLoadingWeather(true);
    setLoadingNotifications(true);
    setLoadingRoute(true);
    setRouteError('');
    try {
      const [orderData, weatherData] = await Promise.all([listOrders(date), getWeather(date)]);
      if (id === sequence.current) {
        setItems(orderData.items);
        setCounts(orderData.counts);
        setRiskProvider(orderData.riskProvider || weatherData.riskProvider || null);
        setForecasts(weatherData.forecasts || []);
      }
    } catch (err) {
      if (id === sequence.current) {
        setError(err.message);
        setItems([]);
        setCounts({ total: 0, pending: 0, delivered: 0, failed: 0, rescheduled: 0 });
        setWeather(null);
        setNotificationsData(null);
        setRouteData(null);
      }
    } finally {
      if (id === sequence.current) {
        setLoadingList(false);
        setLoadingWeather(false);
        setLoadingNotifications(false);
      }
      if (rId === routeSequence.current) {
        setLoadingRoute(false);
      }
    }
  }

  useEffect(() => {
    setError('');
    refresh(day);
    return () => {
      sequence.current += 1;
      routeSequence.current += 1;
    };
  }, [day]);

  async function add(payload, idempotencyKey) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const created = await createOrder(payload);
      setMessage(`Order ${created.orderId.slice(0, 8)} created.`);
      await refresh(payload.date || day);
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function upload(e) {
    e.preventDefault();
    if (!file) {
      setError('Please select a CSV file to upload.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    setCsvImportResult(null);
    try {
      const result = await importOrders(await file.text(), sample);
      setMessage(
        `Created ${result.created} order(s).` +
        (result.errors.length
          ? '\n' + result.errors.map((x) => `Row ${x.row}: ${x.error}`).join('\n')
          : '')
      );
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulate({ locationCell, hour, visibilityM }) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await simulateFog({
        date: day,
        locationCell,
        hour,
        visibilityM,
        clear: false,
      });
      if (res?.riskProvider) setBackendProvider(res.riskProvider);
      const updated = res?.updatedOrders ?? 'affected';
      setMessage(
        `Applied simulated fog (${Math.round(visibilityM)} m) and refreshed risks for ${updated} order(s).`,
      );
      await refresh(day);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSimulation({ locationCell, hour }) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await simulateFog({
        date: day,
        locationCell,
        hour,
        clear: true,
      });
      if (res?.riskProvider) setBackendProvider(res.riskProvider);
      setMessage('Cleared simulated fog override and restored live weather evaluation.');
      await refresh(day);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function openDetail(orderId) {
    setError('');
    try {
      const detail = await getOrder(orderId);
      setSelectedOrder(detail);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleGenerateLink(order) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await generateRescheduleLink(order.orderId);
      const relativePath =
        res.url && res.url.startsWith('/')
          ? res.url
          : res.token
            ? `/reschedule/${encodeURIComponent(order.orderId)}?token=${encodeURIComponent(res.token)}`
            : res.rescheduleUrl || '';
      const fullUrl =
        relativePath.startsWith('http') ? relativePath : `${window.location.origin}${relativePath}`;
      setGeneratedLink({
        orderId: order.orderId,
        customerName: order.name,
        relativePath,
        fullUrl,
        expiresAt: res.expiresAt || null,
        copied: false,
      });
    } catch (err) {
      setError(err.message || 'Unable to generate rescheduling link.');
    } finally {
      setBusy(false);
    }
  }

  async function copyGeneratedLink() {
    if (!generatedLink?.fullUrl) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(generatedLink.fullUrl);
      }
      setGeneratedLink((prev) => (prev ? { ...prev, copied: true } : prev));
    } catch {
      setMessage('Copy the link from the box below.');
    }
  }

  async function retryBackend() {
    setBusy(true);
    setError('');
    setMessage('');
    const reachable = await probeBackend();
    if (reachable) {
      setMessage('Connected to FastAPI backend at http://localhost:8000.');
      await refresh();
    } else {
      setError(
        'FastAPI backend at http://localhost:8000 is still unavailable. Continuing with temporary mock data.',
      );
    }
    setBusy(false);
  }

  async function clearMockData() {
    resetLocalFallback({ clearOnly: true });
    setSelectedOrder(null);
    setMessage('Cleared temporary mock orders.');
    await refresh();
  }

  async function restoreMockSeed() {
    resetLocalFallback({ clearOnly: false });
    setSelectedOrder(null);
    setMessage('Restored labelled mock sample orders for today.');
    const today = todayIST();
    setDay(today);
    await refresh(today);
  }

  const riskCounts = useMemo(() => computeRiskCounts(items), [items]);
  const { cells: availableCells, hours: availableHours } = useMemo(
    () => extractLocationCellsAndHours(items),
    [items],
  );
  const availableAgents = useMemo(() => {
    const set = new Set(['agent-demo']);
    for (const item of items) {
      if (item.agentId) set.add(item.agentId);
    }
    return Array.from(set).sort();
  }, [items]);

  function handleRouteAgentChange(nextAgent) {
    setRouteAgentId(nextAgent);
    refreshRoute(day, nextAgent);
  }

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((o) => {
      const statusOk = statusFilter === 'all' || o.status === statusFilter;
      const riskOk = riskFilter === 'all' || normalizeRiskLevel(o.risk) === riskFilter;
      const searchOk =
        !q ||
        o.name?.toLowerCase().includes(q) ||
        o.address?.toLowerCase().includes(q) ||
        o.slotStart?.includes(q) ||
        (Array.isArray(o.riskReason) && o.riskReason.some((r) => r.toLowerCase().includes(q)));
      return statusOk && riskOk && searchOk;
    });
  }, [items, statusFilter, riskFilter, searchQuery]);

  async function handleTriggerDemoFailure() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await triggerDemoNotificationFailure({ date: day });
      setMessage(
        'Triggered synthetic demo-only forced notification failure. Inspect the Reliability panel below.',
      );
      await refresh(day);
    } catch (err) {
      setError(err.message || 'Unable to trigger demo notification failure.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReplayDlq() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await replayDlqNotifications({ date: day });
      setMessage(`Replayed ${res?.replayed ?? 0} failed/retrying notification(s).`);
      await refresh(day);
    } catch (err) {
      setError(err.message || 'Unable to replay failed notifications.');
    } finally {
      setBusy(false);
    }
  }

  const showForms = activeTab === 'orders';
  const showWeatherPanel = activeTab === 'overview';
  const showRoutePanel = activeTab === 'routes';
  const showReliabilityPanel = activeTab === 'reliability';

  return (
    <main>
      {dataSource === 'fallback' && (
        <div className="fallback-banner" role="status">
          <div>
            <strong>Temporary Mock Data Mode:</strong> FastAPI backend at{' '}
            <code>http://localhost:8000</code> is unreachable. Weather scoring below uses the{' '}
            <strong>Local fallback</strong> rule engine on browser-only mock data (not AWS Lambda).
          </div>
          <div className="fallback-actions">
            <button type="button" className="secondary" disabled={busy} onClick={retryBackend}>
              Retry Backend
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={clearMockData}>
              Clear Mock Data
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={restoreMockSeed}>
              Seed Mock Today
            </button>
          </div>
        </div>
      )}

      <div className="heading">
        <div>
          <p className="eyebrow">OWNER OPERATIONS DASHBOARD</p>
          <h1>Delivery &amp; Weather Risk Overview</h1>
          <p>Weather-aware scheduling, fog risk scoring, and order intake · Asia/Kolkata</p>
        </div>
        <div className="date">
          <label>
            Delivery date
            <input
              type="date"
              value={day}
              required
              disabled={busy}
              onChange={(e) => e.target.value && setDay(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="secondary"
            disabled={busy || day === SAMPLE_DATE}
            onClick={() => setDay(SAMPLE_DATE)}
          >
            Sample date ({SAMPLE_DATE})
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy || loadingList}
            onClick={() => refresh()}
          >
            {loadingList ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      <section className="stats stats-5" aria-label="Delivery summary metrics">
        <article className="panel kpi">
          <span>Total deliveries</span>
          <strong>{counts.total}</strong>
        </article>
        <article className="panel kpi kpi-pending">
          <span>Pending deliveries</span>
          <strong>{counts.pending}</strong>
        </article>
        <article className="panel kpi kpi-delivered">
          <span>Successful deliveries</span>
          <strong>{counts.delivered}</strong>
        </article>
        <article className="panel kpi kpi-failed">
          <span>Failed deliveries</span>
          <strong>{counts.failed}</strong>
        </article>
        <article className="panel kpi kpi-rescheduled">
          <span>Rescheduled deliveries</span>
          <strong>{counts.rescheduled ?? items.filter((x) => Boolean(x.rescheduledAt)).length}</strong>
        </article>
      </section>

      <section className="stats stats-4 risk-kpi-row" aria-label="Weather risk summary metrics">
        <article className="panel kpi risk-kpi-high">
          <span>High-risk deliveries</span>
          <strong>{riskCounts.high}</strong>
        </article>
        <article className="panel kpi risk-kpi-medium">
          <span>Medium-risk deliveries</span>
          <strong>{riskCounts.medium}</strong>
        </article>
        <article className="panel kpi risk-kpi-low">
          <span>Low-risk deliveries</span>
          <strong>{riskCounts.low}</strong>
        </article>
        <article className="panel kpi risk-kpi-unknown">
          <span>Unknown-risk deliveries</span>
          <strong>{riskCounts.unknown}</strong>
        </article>
      </section>

      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}

      {generatedLink && (
        <section className="panel reschedule-link-banner" aria-label="Customer rescheduling link">
          <div>
            <strong>Customer Reschedule Link Ready ({generatedLink.customerName})</strong>
            <p className="hint">
              Share this single-use expiring link with the customer (no login required). Token is not
              saved to browser storage.
              {generatedLink.expiresAt ? ` Expires: ${generatedLink.expiresAt}` : ''}
            </p>
            <input
              type="text"
              readOnly
              aria-label="Generated rescheduling URL"
              value={generatedLink.fullUrl}
              onFocus={(e) => e.target.select()}
            />
          </div>
          <div className="fallback-actions">
            <button type="button" onClick={copyGeneratedLink}>
              {generatedLink.copied ? 'Copied!' : 'Copy Link'}
            </button>
            {generatedLink.relativePath.startsWith('/') && (
              <Link className="btn-link secondary" to={generatedLink.relativePath}>
                Open Customer Portal
              </Link>
            )}
            <button
              type="button"
              className="secondary"
              onClick={() => setGeneratedLink(null)}
            >
              Dismiss
            </button>
          </div>
        </section>
      )}

      {showWeatherPanel && (
        <WeatherIntelligencePanel
          weather={weather}
          loadingWeather={loadingWeather}
          busy={busy}
          dataSource={dataSource}
          backendProvider={backendProvider}
          availableCells={availableCells}
          availableHours={availableHours}
          onSimulate={handleSimulate}
          onReset={handleResetSimulation}
        />
      )}

      {showRoutePanel && (
        <RoutePlanningPanel
          day={day}
          onDayChange={(nextDay) => setDay(nextDay)}
          agentId={routeAgentId}
          onAgentChange={handleRouteAgentChange}
          availableAgents={availableAgents}
          routeData={routeData}
          loadingRoute={loadingRoute}
          busy={busy}
          dataSource={dataSource}
          routeError={routeError}
          weather={weather}
          onPlanRoute={refreshRoute}
          onSimulateFog={handleSimulate}
          onResetFog={handleResetSimulation}
        />
      )}

      {showReliabilityPanel && (
        <NotificationReliabilityPanel
          notificationsData={notificationsData}
          loading={loadingNotifications}
          busy={busy}
          dataSource={dataSource}
          onRefresh={() => refresh(day)}
          onTriggerDemoFailure={handleTriggerDemoFailure}
          onReplayDlq={handleReplayDlq}
        />
      )}

      {showForms && (
        <div className="actions">
          <section className="panel">
            <h2>Add Delivery Order</h2>
            <OrderForm day={day} busy={busy} onSubmit={add} />
          </section>

          <section className="panel">
            <h2>Import Orders (CSV)</h2>
            <p>
              Upload up to 50 deliveries. Exact header:{' '}
              <code>name,contact,address,lat,lng,date,slotStart</code>
            </p>
            <form onSubmit={upload}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                aria-label="CSV file"
                required
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null);
                  setCsvImportResult(null);
                  setCsvRetryHint('');
                }}
              />
              <label className="check">
                <input
                  type="checkbox"
                  checked={sample}
                  onChange={(e) => {
                    setSample(e.target.checked);
                    setCsvRetryHint('');
                  }}
                />{' '}
                Label imported orders as sample data
              </label>
              {csvRetryHint && <small className="hint">{csvRetryHint}</small>}
              <button disabled={busy || !file}>{busy ? 'Uploading…' : 'Upload orders'}</button>
            </form>
            {csvImportResult && csvImportResult.errors.length > 0 && (
              <div className="partial-csv-box" role="status">
                <strong>
                  Partial import: {csvImportResult.created} created, {csvImportResult.errors.length}{' '}
                  failed
                </strong>
                <ul className="reason-list compact">
                  {csvImportResult.errors.map((rowErr) => (
                    <li key={rowErr.row}>
                      Row {rowErr.row}: {rowErr.error}
                    </li>
                  ))}
                </ul>
                <small>
                  Safe retry guidance: Do not re-upload already created rows in a new file. Retrying
                  this exact submission reuses the same Idempotency-Key; otherwise upload only the
                  corrected failed rows.
                </small>
              </div>
            )}
            <p className="hint">
              Switch the date selector to the date in your CSV (e.g. {SAMPLE_DATE} for{' '}
              <code>data/sample_orders.csv</code>) to view imported rows.
            </p>
          </section>
        </div>
      )}

      <section className="panel">
        <h2>Orders</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Slot</th>
                <th>Address</th>
                <th>Status</th>
                <th>Risk</th>
                <th>Visibility / Source</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.orderId}>
                  <td>
                    {o.name}
                    {o.isSample && <small>Sample</small>}
                  </td>
                  <td>{o.slotStart}</td>
                  <td>{o.address}</td>
                  <td>
                    <span className="pill">{o.status}</span>
                  </td>
                  <td>
                    <span className={`pill risk-${o.risk || 'unknown'}`}>
                      {o.risk}
                      {o.riskScore != null ? ` (${o.riskScore})` : ''}
                    </span>
                  </td>
                  <td>
                    {o.visibilityM != null ? `${o.visibilityM}m` : '—'}
                    {o.forecastSource && (
                      <small>
                        {o.forecastSource}
                        {o.riskExecutionMode ? ` · ${o.riskExecutionMode}` : ''}
                      </small>
                    )}
                  </td>
                  <td>
                    <div className="sim-buttons">
                      <button
                        type="button"
                        className="secondary btn-sm"
                        onClick={() => inspectOrder(o.orderId)}
                      >
                        Details
                      </button>
                      {o.risk === 'high' && o.status === 'pending' && (
                        <button
                          type="button"
                          className="btn-sm"
                          disabled={busy}
                          onClick={() => issueRescheduleLink(o.orderId)}
                        >
                          Issue Link
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!items.length && <p>No orders for this date.</p>}
      </section>

      {selectedOrder && (
        <section className="panel detail-panel" aria-label="Order details">
          <div className="detail-header">
            <h2>Order details · {selectedOrder.name}</h2>
            <button type="button" className="secondary btn-sm" onClick={() => setSelectedOrder(null)}>
              Close
            </button>
          </div>
          <p className="hint">
            ID: <code>{selectedOrder.orderId}</code> · Version: <strong>{selectedOrder.version}</strong> ·
            Coordinates: {selectedOrder.lat}, {selectedOrder.lng} · Contact: {selectedOrder.contact}
          </p>
          <p className="hint">
            Risk: <strong>{selectedOrder.risk}</strong>
            {selectedOrder.riskScore != null ? ` (${selectedOrder.riskScore}/100)` : ''} · Execution:{' '}
            <code>{selectedOrder.riskExecutionMode || 'n/a'}</code> · Forecast fetched:{' '}
            {selectedOrder.forecastFetchedAt || 'not fetched'}
          </p>
          <p className="hint">
            Reasons: {(selectedOrder.riskReason || []).join(' | ') || 'None'}
          </p>
        </section>
      )}
    </main>
  );
}
