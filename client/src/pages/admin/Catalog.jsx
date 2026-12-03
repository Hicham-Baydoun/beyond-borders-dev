// /admin/catalog: destinations with photos (FR-CAT-01) and packages (FR-CAT-02).
// A package's departures and prices are edited on its own page (PackageEditor.jsx).
// Nothing is ever deleted: archived items leave search but old bookings keep them.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { destinationSchema, destinationUpdateSchema, packageSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Badge, Button, Modal, Select, Spinner, Table, Textarea, formatPrice, useToast } from '../../components/ui';
import { FormError, FormInput, fieldError } from '../../components/ui/FormField.jsx';
import { mark, tx } from '../../lib/text.js';

export const StatusBadge = ({ status }) =>
  status === 'ACTIVE' ? <Badge tone="success" icon="✓">{tx('Active')}</Badge> : <Badge tone="neutral" icon="–">{tx('Archived')}</Badge>;

export const FormTextarea = ({ form, name, ...props }) => <Textarea {...form.register(name)} error={fieldError(form, name)} {...props} />;

export function DialogButtons({ form, onCancel, label }) {
  return (
    <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
      <Button variant="secondary" onClick={onCancel} disabled={form.formState.isSubmitting}>{tx('Cancel')}</Button>
      <Button type="submit" loading={form.formState.isSubmitting}>{label}</Button>
    </div>
  );
}

// Loads a list and offers reload/replace, with loading and error states.
function useList(path, key) {
  const [state, setState] = useState({ loading: true, error: null, items: [] });
  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api(path)
      .then((r) => setState({ loading: false, error: null, items: r[key] }))
      .catch((err) => setState({ loading: false, error: err.message, items: [] }));
  }, [path, key]);
  useEffect(load, [load]);
  const replace = (item) => setState((s) => ({ ...s, items: s.items.some((i) => i.id === item.id) ? s.items.map((i) => (i.id === item.id ? item : i)) : [...s.items, item] }));
  return { ...state, load, replace };
}

function ListState({ list, label, children }) {
  if (list.loading && !list.items.length) return <div className="flex justify-center py-12"><Spinner label={tx('Loading {{label}}', { label })} /></div>;
  if (list.error) {
    return (
      <Alert tone="danger" title={tx('We could not load the {{label}}', { label })} action={<Button size="sm" variant="secondary" onClick={list.load}>{tx('Try again')}</Button>}>
        {list.error}
      </Alert>
    );
  }
  return children;
}

// ---------- Destinations ----------

function DestinationDialog({ destination, onClose, onSaved }) {
  const editing = Boolean(destination);
  const form = useApiForm(editing ? destinationUpdateSchema : destinationSchema, {
    name: destination?.name ?? '',
    country: destination?.country ?? '',
    description: destination?.description ?? '',
  });
  const onSubmit = form.submit(async (values) => {
    const r = editing
      ? await api(`/destinations/${destination.id}`, { method: 'PATCH', body: values })
      : await api('/destinations', { method: 'POST', body: values });
    onSaved(r.destination);
  });
  return (
    <Modal open onClose={onClose} title={editing ? tx('Edit {{name}}', { name: destination.name }) : tx('Add a destination')} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <FormError form={form} />
        <FormInput form={form} name="name" label={tx('Name')} placeholder={tx('Cappadocia')} required />
        <FormInput form={form} name="country" label={tx('Country')} placeholder={tx('Turkey')} required />
        <FormTextarea form={form} name="description" label={tx('Description')} required />
        <DialogButtons form={form} onCancel={onClose} label={editing ? tx('Save changes') : tx('Add destination')} />
      </form>
    </Modal>
  );
}

function PhotosDialog({ destination, onClose, onSaved }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const upload = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const body = new FormData();
    files.forEach((f) => body.append('photos', f));
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/destinations/${destination.id}/photos`, { method: 'POST', body });
      onSaved(r.destination);
      toast.success(files.length === 1 ? tx('Photo added') : tx('{{length}} photos added', { length: files.length }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (photo) => {
    try {
      const r = await api(`/destinations/${destination.id}/photos/${photo.id}`, { method: 'DELETE' });
      onSaved(r.destination);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal open onClose={onClose} title={tx('Photos of {{name}}', { name: destination.name })}>
      <div className="mt-4 space-y-4">
        <p className="text-sm text-primary-600">{tx('JPG or PNG, at most 5 MB each. Landscapes and landmarks work best.')}</p>
        {error && <Alert tone="danger" title={tx('Not uploaded')}>{error}</Alert>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {destination.photos.map((p, i) => (
            <figure key={p.id} className="relative">
              <img src={p.url} alt={tx('{{name}}, photo {{value}}', { name: destination.name, value: i + 1 })} className="aspect-[4/3] w-full object-cover" />
              <Button size="sm" variant="danger" className="absolute end-1 top-1" onClick={() => remove(p)} aria-label={tx('Delete photo {{value}}', { value: i + 1 })}>✕</Button>
            </figure>
          ))}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-primary-800 underline-offset-4 hover:underline">
          {busy ? <Spinner label={tx('Uploading')} /> : tx('+ Add photos')}
          <input type="file" accept="image/jpeg,image/png" multiple className="sr-only" onChange={upload} disabled={busy} />
        </label>
      </div>
    </Modal>
  );
}

function DestinationsTab() {
  const list = useList('/admin/destinations', 'destinations');
  const toast = useToast();
  const [dialog, setDialog] = useState(null); // { kind: 'edit' | 'photos', destination }

  const setStatus = async (d, action) => {
    try {
      const r = await api(`/destinations/${d.id}/${action}`, { method: 'POST' });
      list.replace(r.destination);
      toast.success(action === 'archive' ? `${d.name} archived` : `${d.name} restored`, action === 'archive' ? tx('It no longer appears in search.') : undefined);
    } catch (err) {
      toast.error('Not changed', err.message);
    }
  };

  const columns = [
    {
      key: 'name',
      header: tx('Destination'),
      render: (d) => (
        <span className="flex items-center gap-3">
          {d.photos[0] ? <img src={d.photos[0].url} alt="" className="h-10 w-14 object-cover" /> : <span className="h-10 w-14 bg-primary-100" aria-hidden="true" />}
          <span>
            <span className="block font-medium text-primary-900">{d.name}</span>
            <span className="block text-xs text-primary-500">{d.country}</span>
          </span>
        </span>
      ),
    },
    { key: 'photos', header: tx('Photos'), align: 'right', render: (d) => d.photos.length },
    { key: 'packageCount', header: tx('Packages'), align: 'right', render: (d) => d.packageCount },
    { key: 'status', header: tx('Status'), render: (d) => <StatusBadge status={d.status} /> },
    {
      key: 'actions',
      header: tx('Actions'),
      align: 'right',
      render: (d) => (
        <span className="inline-flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'photos', destination: d })}>{tx('Photos')}</Button>
          <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'edit', destination: d })}>{tx('Edit')}</Button>
          {d.status === 'ACTIVE' ? (
            <Button size="sm" variant="danger" onClick={() => setStatus(d, 'archive')}>{tx('Archive')}</Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setStatus(d, 'restore')}>{tx('Restore')}</Button>
          )}
        </span>
      ),
    },
  ];

  const saved = (d, message) => {
    list.replace(d);
    if (message) toast.success(message);
  };

  return (
    <section className="space-y-4" aria-label={tx('Destinations')}>
      <div className="flex justify-end">
        <Button onClick={() => setDialog({ kind: 'edit', destination: null })}>{tx('Add destination')}</Button>
      </div>
      <ListState list={list} label="destinations">
        <Table columns={columns} rows={list.items} caption={tx('Destinations')} empty={tx('No destinations yet. Add the first one.')} />
      </ListState>
      {dialog?.kind === 'edit' && (
        <DestinationDialog
          destination={dialog.destination}
          onClose={() => setDialog(null)}
          onSaved={(d) => {
            saved(d, dialog.destination ? tx('Changes saved') : tx('{{name}} added. Now add photos.', { name: d.name }));
            setDialog(dialog.destination ? null : { kind: 'photos', destination: d });
          }}
        />
      )}
      {dialog?.kind === 'photos' && (
        <PhotosDialog
          destination={list.items.find((d) => d.id === dialog.destination.id) ?? dialog.destination}
          onClose={() => setDialog(null)}
          onSaved={(d) => saved(d)}
        />
      )}
    </section>
  );
}

// ---------- Packages ----------

function PackageDialog({ destinations, onClose }) {
  const navigate = useNavigate();
  const form = useApiForm(packageSchema, { destinationId: '', title: '', description: '', durationDays: '', pricePerPerson: '', includedServices: '' });
  const onSubmit = form.submit(async (values) => {
    const r = await api('/packages', { method: 'POST', body: values });
    navigate(`/admin/catalog/packages/${r.package.id}`);
  });
  return (
    <Modal open onClose={onClose} title={tx('Add a package')} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p className="text-sm text-primary-600">{tx('Next you add its departure dates and any seasonal prices.')}</p>
        <FormError form={form} />
        <Select
          label={tx('Destination')}
          required
          placeholder={tx('Choose a destination')}
          options={destinations.filter((d) => d.status === 'ACTIVE').map((d) => ({ value: String(d.id), label: `${d.name}, ${d.country}` }))}
          error={fieldError(form, 'destinationId')}
          {...form.register('destinationId')}
        />
        <FormInput form={form} name="title" label={tx('Title')} placeholder={tx('Cappadocia Balloon Weekend')} required />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormInput form={form} name="durationDays" label={tx('Duration (days)')} type="number" min="1" required />
          <FormInput form={form} name="pricePerPerson" label={tx('Price per person (USD)')} inputMode="decimal" placeholder="540.00" required />
        </div>
        <FormTextarea form={form} name="description" label={tx('Description')} required />
        <FormTextarea form={form} name="includedServices" label={tx('Included services')} hint={tx('One per line or separated by commas.')} rows={3} required />
        <DialogButtons form={form} onCancel={onClose} label={tx('Create package')} />
      </form>
    </Modal>
  );
}

function PackagesTab() {
  const list = useList('/admin/packages', 'packages');
  const destinations = useList('/admin/destinations', 'destinations');
  const toast = useToast();
  const [adding, setAdding] = useState(false);

  const setStatus = async (p, action) => {
    try {
      const r = await api(`/packages/${p.id}/${action}`, { method: 'POST' });
      list.replace(r.package);
      toast.success(action === 'archive' ? `${p.title} archived` : `${p.title} restored`, action === 'archive' ? tx('Existing bookings are not affected.') : undefined);
    } catch (err) {
      toast.error('Not changed', err.message);
    }
  };

  const columns = [
    {
      key: 'title',
      header: tx('Package'),
      render: (p) => (
        <span className="block">
          <span className="block font-medium text-primary-900">{p.title}</span>
          <span className="block text-xs text-primary-500">{tx('{{name}}, {{country}} · {{durationDays}} days', { name: p.destination.name, country: p.destination.country, durationDays: p.durationDays })}</span>
        </span>
      ),
    },
    { key: 'price', header: tx('Per person'), align: 'right', render: (p) => formatPrice(p.pricePerPerson) },
    { key: 'departureCount', header: tx('Departures'), align: 'right', render: (p) => p.departureCount },
    { key: 'status', header: tx('Status'), render: (p) => <StatusBadge status={p.status} /> },
    {
      key: 'actions',
      header: tx('Actions'),
      align: 'right',
      render: (p) => (
        <span className="inline-flex gap-2">
          <Button size="sm" variant="secondary" to={`/admin/catalog/packages/${p.id}`}>{tx('Open')}</Button>
          {p.status === 'ACTIVE' ? (
            <Button size="sm" variant="danger" onClick={() => setStatus(p, 'archive')}>{tx('Archive')}</Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setStatus(p, 'restore')}>{tx('Restore')}</Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <section className="space-y-4" aria-label={tx('Packages')}>
      <div className="flex justify-end">
        <Button onClick={() => setAdding(true)} disabled={!destinations.items.some((d) => d.status === 'ACTIVE')}>{tx('Add package')}</Button>
      </div>
      <ListState list={list} label="packages">
        <Table columns={columns} rows={list.items} caption={tx('Packages')} empty={tx('No packages yet. Add a destination first, then a package.')} />
      </ListState>
      {adding && <PackageDialog destinations={destinations.items} onClose={() => setAdding(false)} />}
    </section>
  );
}

const TABS = [
  { key: 'packages', label: mark('Packages'), Panel: PackagesTab },
  { key: 'destinations', label: mark('Destinations'), Panel: DestinationsTab },
];

export default function Catalog() {
  const [tab, setTab] = useState('packages');
  const { Panel } = TABS.find((t) => t.key === tab);
  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{tx('Administration')}</p>
        <h1 className="mt-2 text-4xl">{tx('Catalog')}</h1>
        <p className="mt-2 max-w-xl text-primary-600">{tx('What customers can find and book. Archived items leave search; bookings already made are never changed.')}</p>
      </header>
      <div role="tablist" aria-label={tx('Catalog')} className="flex gap-6 border-b border-primary-900/15">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 pb-2 text-sm font-semibold ${tab === t.key ? 'border-accent-600 text-primary-900' : 'border-transparent text-primary-500 hover:text-primary-800'}`}
          >
            {tx(t.label)}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        <Panel />
      </div>
    </div>
  );
}
