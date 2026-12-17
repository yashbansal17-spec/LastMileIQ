import { useEffect, useRef, useState } from 'react';
import { createOrder, importOrders, listOrders } from '../api';
import OrderForm from '../components/OrderForm';

const todayIST = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(p => [p.type, p.value]));
  return [parts.year, parts.month, parts.day].join('-');
};
export default function Dashboard() {
  const [day, setDay] = useState(todayIST);
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ total: 0, delivered: 0 });
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState(true);
  const [file, setFile] = useState(null);
  const sequence = useRef(0);
  async function refresh(date = day) {
    const id = ++sequence.current;
    try {
      const data = await listOrders(date);
      if (id === sequence.current) { setItems(data.items); setCounts(data.counts); }
    } catch (err) { if (id === sequence.current) { setError(err.message); setItems([]); setCounts({total:0,delivered:0}); } }
  }
  useEffect(() => { setError(''); refresh(day); return () => { sequence.current++; }; }, [day]);
  async function add(payload) {
    setBusy(true); setError(''); setMessage('');
    try { await createOrder(payload); setMessage('Order created. Refresh if the index has not caught up.'); await refresh(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function upload(e) {
    e.preventDefault(); if (!file) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await importOrders(await file.text(), sample);
      setMessage(`Created ${result.created} order(s).` + (result.errors.length ? '\n' + result.errors.map(x => `Row ${x.row}: ${x.error}`).join('\n') : ''));
      await refresh();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <main>
    <div className="heading"><div><p className="eyebrow">OWNER WORKSPACE</p><h1>Delivery overview</h1><p>Manage scheduled deliveries · Asia/Kolkata</p></div><div className="date"><label>Delivery date<input type="date" value={day} required disabled={busy} onChange={e => e.target.value && setDay(e.target.value)} /></label><button className="secondary" disabled={busy} onClick={() => refresh()}>Refresh</button></div></div>
    <div className="stats"><article className="panel"><span>Total orders</span><strong>{counts.total}</strong></article><article className="panel"><span>Delivered</span><strong>{counts.delivered}</strong></article><article className="panel"><span>Pending</span><strong>{items.filter(x=>x.status==='pending').length}</strong></article></div>
    {error && <div className="error" role="alert">{error}</div>}
    {message && <div className="notice" role="status">{message}</div>}
    <div className="actions"><section className="panel"><h2>Add delivery</h2><OrderForm day={day} busy={busy} onSubmit={add}/></section>
    <section className="panel"><h2>Import CSV</h2><p>Upload up to 50 deliveries. Header: name, contact, address, lat, lng, date, slotStart</p>
      <form onSubmit={upload}><input type="file" accept=".csv,text/csv" required onChange={e=>setFile(e.target.files[0])}/><label className="check"><input type="checkbox" checked={sample} onChange={e=>setSample(e.target.checked)}/> Label these orders as sample data</label><button disabled={busy || !file}>Upload orders</button></form>
      <p className="hint">Use the date in your CSV to view imported orders. Do not retry an entire partially successful upload.</p></section></div>
    <section className="panel"><h2>Orders</h2><div className="table-wrap"><table><thead><tr><th>Customer</th><th>Slot</th><th>Address</th><th>Status</th><th>Risk</th></tr></thead><tbody>{items.map(o=><tr key={o.orderId}><td>{o.name}{o.isSample && <small>Sample</small>}</td><td>{o.slotStart}</td><td>{o.address}</td><td><span className="pill">{o.status}</span></td><td>{o.risk}</td></tr>)}</tbody></table></div>{!items.length && <p>No orders for this date.</p>}</section>
  </main>;
}
