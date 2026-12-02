// /admin/invoice-layout (super admins): design the invoice. The fields come from the database, grouped by entity
// (booking, customer, trip...), each entity with its fields under it. Place them on the A4 page with text, lines and
// tables (travelers, extras, payments, price lines), preview the PDF with a sample or a real booking, and save: every
// invoice prints with the newest saved layout. "Use the standard invoice" goes back to the built-in one.
import { useCallback, useEffect, useState } from 'react';
import { STANDARD_INVOICE_LAYOUT } from '@bb/shared';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, ConfirmDialog, Input, Modal, Spinner, useToast } from '../../components/ui';
import FieldPalette from './invoice/FieldPalette.jsx';
import LayoutCanvas from './invoice/LayoutCanvas.jsx';
import ElementProperties from './invoice/ElementProperties.jsx';
import { PAGE, addColumn, copyLayout, entityOf, fieldElement, lineElement, newId, nextY, tableElement, textElement } from './invoice/layoutTools.js';

const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const problemOf = (err) => [err.message, ...Object.values(err.details ?? {}).flat().filter((m) => typeof m === 'string' && m !== err.message)].slice(0, 2).join(' ');

export default function InvoiceLayout() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, entities: [], history: [], inUse: null });
  const [elements, setElements] = useState([]);
  const [saved, setSaved] = useState('[]');
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState(null); // 'save' | 'standard' | 'preview'
  const [reference, setReference] = useState('');
  const [preview, setPreview] = useState(null); // the PDF address, while the preview is open
  const [confirmStandard, setConfirmStandard] = useState(false);

  const load = useCallback(() => {
    api('/admin/invoice-layout')
      .then((d) => {
        const els = (d.layout ?? d.lastDesigned)?.elements ?? [];
        setState({ loading: false, error: null, entities: d.entities, history: d.history, inUse: d.history[0] ?? null });
        setElements(els);
        setSaved(JSON.stringify(els));
      })
      .catch((err) => setState((s) => ({ ...s, loading: false, error: err.message })));
  }, []);
  useEffect(load, [load]);

  const dirty = JSON.stringify(elements) !== saved;
  const builtInInUse = !state.inUse || state.inUse.builtIn;
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const selected = elements.find((el) => el.id === selectedId) ?? null;
  const update = (id, patch) => setElements((list) => list.map((el) => (el.id === id ? { ...el, ...patch } : el)));
  const remove = (id) => {
    setElements((list) => list.filter((el) => el.id !== id));
    setSelectedId(null);
  };
  const put = (el) => {
    setElements((list) => [...list, el]);
    setSelectedId(el.id);
  };

  // From the left panel: a click (at = null: under the last element) or a drop on the page (at: the point).
  function add(item, at = null) {
    const spot = at ?? { x: 50, y: nextY(elements) };
    if (item.kind === 'text') return put(textElement(spot));
    if (item.kind === 'line') return put(lineElement(spot));
    const entity = entityOf(state.entities, item.entity);
    if (!entity) return;
    if (item.kind === 'table') return put(tableElement(entity, entity.fields.slice(0, 4).map((f) => f.key), at ?? { x: 50, y: nextY(elements) }));
    if (!entity.many) return put(fieldElement(`${entity.key}.${item.field}`, spot));
    // A field of a list: a column of the selected table of that list, or a new table.
    if (!at && selected?.type === 'table' && selected.entity === entity.key) {
      if (selected.columns.some((c) => c.field === item.field)) return toast.info('Already a column', 'This table already has that column.');
      if (selected.columns.length >= 10) return toast.error('Too many columns', 'A table can have at most 10 columns.');
      return update(selected.id, { columns: addColumn(selected, entity, item.field).columns });
    }
    put(tableElement(entity, [item.field], at ? { x: at.x, y: at.y } : { x: 50, y: nextY(elements) }));
  }

  async function save(layout, what) {
    setBusy(what);
    try {
      const r = await api('/admin/invoice-layout', { method: 'PUT', body: { layout } });
      toast.success(layout ? 'Layout saved' : 'Standard invoice', r.message);
      setConfirmStandard(false);
      load();
    } catch (err) {
      toast.error('Could not save the layout', problemOf(err));
    } finally {
      setBusy(null);
    }
  }

  async function openPreview() {
    setBusy('preview');
    try {
      await api('/admin/invoice-layout/preview', { method: 'POST', body: { layout: { elements }, reference: reference.trim().toUpperCase() } });
      setPreview(`/api/v1/admin/invoice-layout/preview?at=${Date.now()}`);
    } catch (err) {
      toast.error('Could not preview the layout', problemOf(err));
    } finally {
      setBusy(null);
    }
  }

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label="Loading the invoice layout" /></div>;
  if (state.error) return <Alert tone="danger" title="We could not load the invoice layout">{state.error}</Alert>;

  const inUse = state.inUse;
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="eyebrow text-accent-700">Administration</p>
        <h1 className="mt-2 text-4xl">Invoice layout</h1>
        <p className="max-w-3xl text-primary-600">
          Design the invoice every branch prints. The fields come from the database, grouped by what they describe: the booking, the customer, the trip,
          and lists such as travelers and payments, printed as tables.
        </p>
        <p className="text-sm text-primary-700">
          Invoices now print with{' '}
          {inUse && !inUse.builtIn ? (
            <strong>the layout saved on {when.format(new Date(inUse.createdAt))} by {inUse.createdBy}</strong>
          ) : (
            <strong>the standard invoice</strong>
          )}
          .{builtInInUse && elements.length > 0 && ' Save to print invoices with the layout below.'}
          {dirty && <Badge tone="warning" className="ml-2">Unsaved changes</Badge>}
        </p>
      </header>

      <div className="flex flex-wrap items-end gap-2">
        <Button variant="secondary" onClick={() => { setElements(copyLayout(STANDARD_INVOICE_LAYOUT)); setSelectedId(null); }}>Start from the standard layout</Button>
        <Button variant="ghost" disabled={!elements.length} onClick={() => { setElements([]); setSelectedId(null); }}>Clear the page</Button>
        <Button variant="ghost" disabled={!dirty} onClick={() => { setElements(JSON.parse(saved)); setSelectedId(null); }}>Undo changes</Button>
        <span className="hidden flex-1 sm:block" />
        <Input label="Preview with booking" className="w-40" maxLength={6} placeholder="Sample" value={reference} onChange={(e) => setReference(e.target.value)} hint="Empty: a sample booking" />
        <Button variant="secondary" disabled={!elements.length} loading={busy === 'preview'} onClick={openPreview}>Preview PDF</Button>
        <Button disabled={!elements.length || (!dirty && !builtInInUse)} loading={busy === 'save'} onClick={() => save({ elements }, 'save')}>Save layout</Button>
      </div>

      <div className="grid gap-6 xl:grid-cols-[15rem_minmax(0,1fr)_17rem]">
        <FieldPalette entities={state.entities} selectedTable={selected?.type === 'table' ? selected : null} onAdd={(item) => add(item)} />
        <LayoutCanvas
          elements={elements}
          entities={state.entities}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onChange={update}
          onRemove={remove}
          onDrop={(item, at) => add(item, { x: Math.min(at.x, PAGE.width - 60), y: at.y })}
        />
        <ElementProperties
          el={selected}
          entities={state.entities}
          onChange={(patch) => update(selected.id, patch)}
          onRemove={() => remove(selected.id)}
          onDuplicate={() => put({ ...selected, id: newId(), y: Math.min(selected.y + 16, PAGE.height - 20), ...(selected.columns && { columns: selected.columns.map((c) => ({ ...c })) }) })}
        />
      </div>

      <section aria-labelledby="versions-title" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="versions-title" className="text-2xl">Saved versions</h2>
          <Button variant="ghost" disabled={builtInInUse} onClick={() => setConfirmStandard(true)}>Use the standard invoice</Button>
        </div>
        {state.history.length === 0 ? (
          <p className="text-sm text-primary-600">Nothing saved yet: invoices print with the standard layout.</p>
        ) : (
          <ol className="divide-y divide-primary-900/10 border border-primary-900/10 text-sm">
            {state.history.map((v, i) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="tabular-nums">{when.format(new Date(v.createdAt))}</span>
                <span className="text-primary-600">{v.createdBy}</span>
                <span>{v.builtIn ? 'Back to the standard invoice' : 'Designed layout'}</span>
                {i === 0 && <Badge tone="success">In use</Badge>}
              </li>
            ))}
          </ol>
        )}
      </section>

      <ConfirmDialog
        open={confirmStandard}
        title="Use the standard invoice?"
        confirmLabel="Use the standard invoice"
        loading={busy === 'standard'}
        onCancel={() => setConfirmStandard(false)}
        onConfirm={() => save(null, 'standard')}
      >
        Every invoice prints with the built-in layout again. Your designed layout stays on this page: save it again to put it back in use.
      </ConfirmDialog>

      <Modal open={Boolean(preview)} onClose={() => setPreview(null)} title="Invoice preview">
        {preview && (
          <div className="space-y-3">
            <iframe title="Invoice preview" src={preview} className="h-[70vh] w-full border border-primary-900/10 bg-white" />
            <p className="text-sm">
              Not showing? <a className="font-semibold underline" href={preview} target="_blank" rel="noreferrer">Open the preview in a new tab</a>.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
