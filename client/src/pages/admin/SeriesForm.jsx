import { useState } from 'react';
import { api } from '../../lib/api.js';
import { Button, Input, Modal, Select } from '../../components/ui';

export default function SeriesForm({ id, onClose, onSaved }) {
  const [repeat, setRepeat] = useState('weekly');
  const [limit, setLimit] = useState('count');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const body = { first: values.get('first'), repeat, totalPlaces: Number(values.get('totalPlaces')),
      interval: Number(values.get('interval') || 1), [limit]: limit === 'count' ? Number(values.get('count')) : values.get('end') };
    setBusy(true);
    setError('');
    try {
      const result = await api('/packages/' + id + '/series' + (preview ? '' : '/preview'), { method: 'POST', body });
      if (preview) onSaved(result);
      else setPreview(result);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal open title="Add departure series" onClose={onClose} dismissible={!busy}>
      <form className="space-y-4" onSubmit={submit} onChange={() => setPreview(null)}>
        <fieldset disabled={busy} className="grid gap-3">
          <Input label="First departure" required name="first" type="date" />
          <Select label="Repeat" value={repeat} onChange={e => setRepeat(e.target.value)} options={[
            { value: 'weekly', label: 'Weekly' }, { value: 'days', label: 'Every N days' }, { value: 'monthly', label: 'Monthly' },
          ]} />
          {repeat === 'days' && <Input label="Days between departures" required name="interval" type="number" defaultValue="2" min="1" max="365" />}
          <Select label="End series by" value={limit} onChange={e => setLimit(e.target.value)} options={[
            { value: 'count', label: 'Number of departures' }, { value: 'end', label: 'Last departure date' },
          ]} />
          {limit === 'count' ? <Input label="Departure count" required name="count" type="number" min="1" max="500" defaultValue="4" />
            : <Input label="End date" required name="end" type="date" />}
          <Input label="Places per departure" required name="totalPlaces" type="number" min="1" max="500" defaultValue="20" />
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {preview && <ul className="max-h-48 overflow-y-auto" aria-label="Departure preview">{preview.dates.map(d =>
          <li key={d.departureDate}>{d.departureDate} to {d.returnDate}{preview.skipped.includes(d.departureDate) && ' (already exists, skipped)'}</li>)}</ul>}
        <Button type="submit" disabled={busy}>{preview ? 'Save series' : 'Preview dates'}</Button>
      </form>
    </Modal>
  );
}
