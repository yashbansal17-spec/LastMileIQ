export default function OrderForm({ day, busy, onSubmit }) {
  function submit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    onSubmit({ ...Object.fromEntries(form), date: day, sample: form.has('sample') });
  }
  return <form onSubmit={submit}>
    <div className="fields"><label>Customer name<input required name="name" maxLength={100}/></label><label>Contact<input required name="contact" type="tel" maxLength={25}/></label></div>
    <label>Address<input required name="address" maxLength={300}/></label>
    <div className="fields"><label>Latitude<input required name="lat" type="number" step="any" min="-90" max="90"/></label><label>Longitude<input required name="lng" type="number" step="any" min="-180" max="180"/></label></div>
    <label>Slot start (IST)<input name="slotStart" type="time" required/></label>
    <label className="check"><input name="sample" type="checkbox"/> Sample order</label>
    <button disabled={busy}>Create order</button>
  </form>;
}
