import { useEffect, useState } from 'react';
import { getRescheduleOptions, submitRescheduleAction } from '../api';

export default function Reschedule({ orderId, token }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selectedSlot, setSelectedSlot] = useState('');
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');

  useEffect(() => {
    if (!token) {
      setError('Missing reschedule token.');
      setLoading(false);
      return;
    }
    getRescheduleOptions(orderId, token)
      .then((res) => {
        setData(res);
        setAddress(res.address || '');
        setLat(String(res.lat ?? ''));
        setLng(String(res.lng ?? ''));
        if (res.recommendations?.length) {
          const first = res.recommendations[0];
          setSelectedSlot(`${first.date}|${first.slotStart}`);
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [orderId, token]);

  async function runAction(action) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const payload = { token, action };
      if (action === 'reschedule') {
        const [newDate, newSlotStart] = selectedSlot.split('|');
        payload.newDate = newDate;
        payload.newSlotStart = newSlotStart;
      }
      if (action === 'correct_address') {
        payload.address = address;
        payload.lat = lat;
        payload.lng = lng;
      }
      const res = await submitRescheduleAction(orderId, payload);
      setMessage(
        `Updated (${res.action}). Slot: ${res.order.date} ${res.order.slotStart} · Risk: ${res.order.risk}`
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <main className="login">
        <section className="panel">Loading delivery details…</section>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="login">
        <section className="panel">
          <div className="brand">LastMileIQ</div>
          <h1>Reschedule link unavailable</h1>
          <div role="alert" className="error">
            {error || 'Invalid or expired link.'}
          </div>
        </section>
      </main>
    );
  }

  return (
    <main>
      <div className="heading">
        <div>
          <p className="eyebrow">CUSTOMER DELIVERY PORTAL</p>
          <h1>Hello, {data.customerName}</h1>
          <p>
            Current slot: <strong>{data.date} {data.slotStart}</strong> · Risk:{' '}
            <span className={`pill risk-${data.risk}`}>{data.risk}</span>
          </p>
        </div>
      </div>
      {error && <div role="alert" className="error">{error}</div>}
      {message && <div role="status" className="notice">{message}</div>}
      <div className="actions">
        <section className="panel">
          <h2>Choose a recommended slot</h2>
          {data.recommendations.length ? (
            <>
              <label>
                Recommended slots
                <select value={selectedSlot} disabled={busy || !!message} onChange={(e) => setSelectedSlot(e.target.value)}>
                  {data.recommendations.map((rec) => (
                    <option key={`${rec.date}|${rec.slotStart}`} value={`${rec.date}|${rec.slotStart}`}>
                      {rec.date} {rec.slotStart} — {rec.reason}
                    </option>
                  ))}
                </select>
              </label>
              <div className="sim-buttons" style={{ marginTop: '0.8rem' }}>
                <button type="button" disabled={busy || !!message || !selectedSlot} onClick={() => runAction('reschedule')}>
                  Reschedule slot
                </button>
                <button type="button" className="secondary" disabled={busy || !!message} onClick={() => runAction('confirm')}>
                  Confirm current slot
                </button>
              </div>
            </>
          ) : (
            <button type="button" disabled={busy || !!message} onClick={() => runAction('confirm')}>
              Confirm current slot
            </button>
          )}
        </section>
        <section className="panel">
          <h2>Correct delivery address</h2>
          <label>
            Address
            <input value={address} disabled={busy || !!message} onChange={(e) => setAddress(e.target.value)} />
          </label>
          <div className="fields" style={{ marginTop: '0.6rem' }}>
            <label>
              Latitude
              <input value={lat} type="number" step="any" disabled={busy || !!message} onChange={(e) => setLat(e.target.value)} />
            </label>
            <label>
              Longitude
              <input value={lng} type="number" step="any" disabled={busy || !!message} onChange={(e) => setLng(e.target.value)} />
            </label>
          </div>
          <button type="button" className="secondary" style={{ marginTop: '0.8rem' }} disabled={busy || !!message} onClick={() => runAction('correct_address')}>
            Update address & coordinates
          </button>
        </section>
      </div>
    </main>
  );
}
