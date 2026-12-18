import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createOrder,
  createRescheduleLink,
  getOrder,
  getWeather,
  importOrders,
  listOrders,
  refreshWeather,
  simulateWeather,
} from '../api';
import OrderForm from '../components/OrderForm';

const todayIST = () => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  return [parts.year, parts.month, parts.day].join('-');
};

const toCell = (lat, lng) => `${Number(lat).toFixed(2)},${Number(lng).toFixed(2)}`;

export default function Dashboard({ health }) {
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
  const [sample, setSample] = useState(true);
  const [file, setFile] = useState(null);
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
        setCounts({ total: 0, delivered: 0, highRisk: 0 });
      }
    }
  }

  useEffect(() => {
    setError('');
    setSelectedOrder(null);
    refresh(day);
    return () => {
      sequence.current++;
    };
  }, [day]);

  async function add(payload) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const created = await createOrder(payload);
      setMessage(`Order ${created.orderId.slice(0, 8)} created.`);
      await refresh(payload.date || day);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function upload(e) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError('');
    setMessage('');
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

  async function handleLiveWeather() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await refreshWeather(day);
      const exec = res.riskExecution?.executedOn || 'local';
      const fallbackNote = res.preservedFallbackUsed
        ? ' (Open-Meteo partial/failed; preserved cached forecasts)'
        : '';
      setMessage(
        `Weather refreshed for ${res.refreshedCells.length}/${res.checkedCells} cell(s); recalculated ${res.updatedOrders} order(s) via ${exec}${fallbackNote}.`
      );
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulate(clear = false) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await simulateWeather({
        locationCell: simCell,
        date: day,
        slotStart: simSlot,
        visibilityM: clear ? null : Number(simVisibility),
        clear,
      });
      const exec = res.riskExecution?.executedOn || 'local';
      setMessage(
        clear
          ? `Cleared simulation for ${res.locationCell} @ ${res.hour}; recalculated ${res.updatedOrders} order(s) via ${exec}.`
          : `Simulated ${simVisibility}m visibility for ${res.locationCell} @ ${res.hour}; recalculated ${res.updatedOrders} order(s) via ${exec}.`
      );
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function inspectOrder(orderId) {
    setError('');
    try {
      setSelectedOrder(await getOrder(orderId));
    } catch (err) {
      setError(err.message);
    }
  }

  async function issueRescheduleLink(orderId) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const link = await createRescheduleLink(orderId);
      const fullUrl = `${window.location.origin}${link.rescheduleUrl}`;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl).catch(() => {});
      }
      setMessage(`Reschedule link issued (expires ${link.expiresAt}): ${fullUrl}`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const adapters = health?.adapters;
  const highRiskCount = counts.highRisk ?? items.filter((x) => x.risk === 'high').length;

  return (
    <main>
      <div className="heading">
        <div>
          <p className="eyebrow">OWNER WORKSPACE</p>
          <h1>Delivery overview</h1>
          <p>Manage scheduled deliveries · Asia/Kolkata</p>
          {adapters && (
            <p className="hint">
              Adapters: storage=<code>{adapters.storage?.backend}</code> · auth=
              <code>{adapters.auth?.backend}</code> · risk=
              <code>{riskProvider?.backend || adapters.risk?.backend}</code> · notifications=
              <code>{adapters.notifications?.backend}</code>
            </p>
          )}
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
          <button className="secondary" disabled={busy} onClick={() => refresh()}>
            Refresh
          </button>
        </div>
      </div>

      <div className="stats stats-4">
        <article className="panel">
          <span>Total orders</span>
          <strong>{counts.total}</strong>
        </article>
        <article className="panel">
          <span>High risk</span>
          <strong className="stat-high">{highRiskCount}</strong>
        </article>
        <article className="panel">
          <span>Delivered</span>
          <strong>{counts.delivered}</strong>
        </article>
        <article className="panel">
          <span>Pending</span>
          <strong>{items.filter((x) => x.status === 'pending').length}</strong>
        </article>
      </div>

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

      <section className="panel sim-panel">
        <div className="detail-header">
          <div>
            <h2>Weather & Fog Risk Simulator</h2>
            <p className="hint">
              Fetch live Open-Meteo hourly visibility or simulate dense fog to test deterministic risk scoring.
            </p>
          </div>
          <button type="button" disabled={busy} onClick={handleLiveWeather}>
            Fetch Live Open-Meteo
          </button>
        </div>
        <div className="sim-controls">
          <label>
            Location cell
            <select value={simCell} disabled={busy} onChange={(e) => setSimCell(e.target.value)}>
              {availableCells.map((cell) => (
                <option key={cell} value={cell}>
                  {cell}
                </option>
              ))}
            </select>
          </label>
          <label>
            Slot (IST)
            <select value={simSlot} disabled={busy} onChange={(e) => setSimSlot(e.target.value)}>
              {availableSlots.map((slot) => (
                <option key={slot} value={slot}>
                  {slot}
                </option>
              ))}
            </select>
          </label>
          <label>
            Fog visibility: <strong>{simVisibility}m</strong>
            <input
              type="range"
              min="50"
              max="1000"
              step="10"
              value={simVisibility}
              disabled={busy}
              onChange={(e) => setSimVisibility(Number(e.target.value))}
            />
          </label>
          <div className="sim-buttons">
            <button type="button" disabled={busy} onClick={() => handleSimulate(false)}>
              Apply Fog
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => handleSimulate(true)}>
              Clear Override
            </button>
          </div>
        </div>
        {forecasts.length > 0 && (
          <p className="hint">
            Cached forecasts for {day}: {forecasts.length} cell-hour entries (
            {forecasts.filter((f) => f.isSimulated).length} simulated,{' '}
            {forecasts.filter((f) => f.isStale).length} stale)
          </p>
        )}
      </section>

      <div className="actions">
        <section className="panel">
          <h2>Add delivery</h2>
          <OrderForm day={day} busy={busy} onSubmit={add} />
        </section>
        <section className="panel">
          <h2>Import CSV</h2>
          <p>Upload up to 50 deliveries. Header: name, contact, address, lat, lng, date, slotStart</p>
          <form onSubmit={upload}>
            <input
              type="file"
              accept=".csv,text/csv"
              required
              onChange={(e) => setFile(e.target.files[0])}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={sample}
                onChange={(e) => setSample(e.target.checked)}
              />{' '}
              Label these orders as sample data
            </label>
            <button disabled={busy || !file}>Upload orders</button>
          </form>
          <p className="hint">
            Use the date in your CSV (e.g. 2026-12-20 for sample_orders.csv) to view imported orders.
          </p>
        </section>
      </div>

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
