// /admin/invoice-forms/:id (super admins; "new" for a new form): design one invoice form. The fields come from the
// database, grouped by entity (booking, customer, trip...), each entity with its fields under it. Place them on the A4
// page with text, lines and tables (travelers, extras, payments, price lines), preview the PDF with a sample or a real
// booking, and save. Which branch prints with the form is chosen on /admin/invoice-forms.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { STANDARD_INVOICE_LAYOUT } from '@bb/shared';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Input, Modal, Spinner, useToast } from '../../components/ui';
import FieldPalette from './invoice/FieldPalette.jsx';
import LayoutCanvas from './invoice/LayoutCanvas.jsx';
import ElementProperties from './invoice/ElementProperties.jsx';
import { PAGE, addColumn, copyLayout, entityOf, fieldElement, lineElement, logoElement, newId, nextY, tableElement, textElement } from './invoice/layoutTools.js';
import { tx } from '../../lib/text.js';

const problemOf = (err) => [err.message, ...Object.values(err.details ?? {}).flat().filter((m) => typeof m === 'string' && m !== err.message)].slice(0, 2).join(' ');
const snapshot = (name, elements) => JSON.stringify({ name: name.trim(), elements });

export default function InvoiceFormEditor() {
  const { id } = useParams();
  const isNew = id === 'new';
  const navigate = useNavigate();
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, entities: [], form: null });
  const [name, setName] = useState('');
  const [elements, setElements] = useState([]);
  const [saved, setSaved] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [busy, setBusy] = useState(null); // 'save' | 'preview'
  const [reference, setReference] = useState('');
  const [preview, setPreview] = useState(null); // the PDF address, while the preview is open

  // The id of a form this page has just created: opening its address keeps the page as it is (edits made while it
  // was saving stay, and stay marked unsaved).
  const created = useRef(null);

  const load = useCallback(() => {
    Promise.all([api('/admin/invoice-forms/fields'), isNew ? null : api(`/admin/invoice-forms/${id}`)])
      .then(([fields, one]) => {
        const form = one?.form ?? null;
        if (form && created.current === form.id) {
          created.current = null;
          setState({ loading: false, error: null, entities: fields.entities, form });
          return;
        }
        // A new form starts from the standard layout: most forms change a few things.
        const els = form ? form.layout.elements : copyLayout(STANDARD_INVOICE_LAYOUT);
        setState({ loading: false, error: null, entities: fields.entities, form });
        setName(form?.name ?? '');
        setElements(els);
        setSaved(form ? snapshot(form.name, els) : null);
        setSelectedId(null);
      })
      .catch((err) => setState((s) => ({ ...s, loading: false, error: err.message })));
  }, [id, isNew]);
  useEffect(load, [load]);

  const dirty = snapshot(name, elements) !== saved;
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const selected = elements.find((el) => el.id === selectedId) ?? null;
  const update = (elId, patch) => setElements((list) => list.map((el) => (el.id === elId ? { ...el, ...patch } : el)));
  const remove = (elId) => {
    setElements((list) => list.filter((el) => el.id !== elId));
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
    if (item.kind === 'logo') return put(logoElement(spot));
    const entity = entityOf(state.entities, item.entity);
    if (!entity) return;
    if (item.kind === 'table') return put(tableElement(entity, entity.fields.slice(0, 4).map((f) => f.key), spot));
    if (!entity.many) return put(fieldElement(`${entity.key}.${item.field}`, spot));
    // A field of a list: a column of the selected table of that list, or a new table.
    if (!at && selected?.type === 'table' && selected.entity === entity.key) {
      if (selected.columns.some((c) => c.field === item.field)) return toast.info(tx('Already a column'), tx('This table already has that column.'));
      if (selected.columns.length >= 10) return toast.error('Too many columns', 'A table can have at most 10 columns.');
      return update(selected.id, { columns: addColumn(selected, entity, item.field).columns });
    }
    put(tableElement(entity, [item.field], spot));
  }

  async function save() {
    setBusy('save');
    try {
      const body = { name: name.trim(), layout: { elements } };
      const r = isNew ? await api('/admin/invoice-forms', { method: 'POST', body }) : await api(`/admin/invoice-forms/${id}`, { method: 'PATCH', body });
      toast.success(tx('Form saved'), r.message);
      setSaved(snapshot(r.form.name, r.form.layout.elements));
      setState((s) => ({ ...s, form: r.form }));
      if (isNew) {
        created.current = r.form.id;
        navigate(`/admin/invoice-forms/${r.form.id}`, { replace: true });
      }
    } catch (err) {
      toast.error('Could not save the form', problemOf(err));
    } finally {
      setBusy(null);
    }
  }

  async function openPreview() {
    setBusy('preview');
    try {
      await api('/admin/invoice-forms/preview', { method: 'POST', body: { layout: { elements }, reference: reference.trim().toUpperCase() } });
      setPreview(`/api/v1/admin/invoice-forms/preview?at=${Date.now()}`);
    } catch (err) {
      toast.error('Could not preview the form', problemOf(err));
    } finally {
      setBusy(null);
    }
  }

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label={tx('Loading the invoice form')} /></div>;
  if (state.error) {
    return <Alert tone="danger" title={tx('We could not open this form')} action={<Button size="sm" variant="secondary" to="/admin/invoice-forms">{tx('Back to the forms')}</Button>}>{state.error}</Alert>;
  }

  const form = state.form;
  const users = form ? form.branchIds.length : 0;
  return (
    <div className="space-y-6">
      <Link to="/admin/invoice-forms" className="text-sm font-semibold text-primary-700 hover:text-primary-900">{tx('← Invoice forms')}</Link>
      <header className="space-y-2">
        <p className="eyebrow text-accent-700">{tx('Invoice form')}</p>
        <h1 className="mt-2 text-4xl">{isNew ? tx('New invoice form') : form.name}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-primary-700">
          {isNew ? (
            tx('It starts from the standard layout. After saving, choose the branches that print with it on the forms page.')
          ) : (
            <>
              {form.isDefault && <Badge tone="success">{tx('Default form')}</Badge>}
              {users ? (users === 1 ? tx('Printed by 1 branch: saving changes their invoices at once.') : tx('Printed by {{users}} branches: saving changes their invoices at once.', { users })) : !form.isDefault && tx('No branch prints with it yet.')}
            </>
          )}
          {dirty && !isNew && <Badge tone="warning">{tx('Unsaved changes')}</Badge>}
        </p>
      </header>

      <div className="flex flex-wrap items-end gap-2">
        <Input label={tx('Form name')} className="w-full sm:w-72" maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} placeholder={tx('For example Hamra invoice')} />
        <Button variant="secondary" onClick={() => { setElements(copyLayout(STANDARD_INVOICE_LAYOUT)); setSelectedId(null); }}>{tx('Start from the standard layout')}</Button>
        <Button variant="ghost" disabled={!elements.length} onClick={() => { setElements([]); setSelectedId(null); }}>{tx('Clear the page')}</Button>
        {!isNew && <Button variant="ghost" disabled={!dirty} onClick={load}>{tx('Undo changes')}</Button>}
        <span className="hidden flex-1 lg:block" />
        <Input label={tx('Preview with booking')} className="w-40" maxLength={6} placeholder={tx('Sample')} value={reference} onChange={(e) => setReference(e.target.value)} hint={tx('Empty: a sample booking')} />
        <Button variant="secondary" disabled={!elements.length} loading={busy === 'preview'} onClick={openPreview}>{tx('Preview PDF')}</Button>
        <Button disabled={!elements.length || !name.trim() || (!dirty && !isNew)} loading={busy === 'save'} onClick={save}>{tx('Save form')}</Button>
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

      <Modal open={Boolean(preview)} onClose={() => setPreview(null)} title={tx('Invoice preview')}>
        {preview && (
          <div className="space-y-3">
            <iframe title={tx('Invoice preview')} src={preview} className="h-[70vh] w-full border border-primary-900/10 bg-white" />
            <p className="text-sm">
              {tx('Not showing?')} <a className="font-semibold underline" href={preview} target="_blank" rel="noreferrer">{tx('Open the preview in a new tab')}</a>.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
