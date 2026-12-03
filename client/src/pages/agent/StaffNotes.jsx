import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Alert, Badge, Button, Checkbox, EmptyState, Input, Select, Spinner, Textarea } from '../../components/ui';
import { tx } from '../../lib/text.js';

export function TagBadges({ tags = [] }) {
  return <span className="inline-flex flex-wrap gap-1">{tags.map(t => <Badge key={t.id} tone="neutral">{t.name}</Badge>)}</span>;
}

export default function StaffNotes({ customer, refresh }) {
  const { user } = useAuth();
  const admin = user.role !== 'AGENT';
  const headOffice = user.role === 'SUPER_ADMIN'; // the tag list is shared by every branch
  const [tags, setTags] = useState([]);
  const [notes, setNotes] = useState([]);
  const [editing, setEditing] = useState(null);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [tagId, setTagId] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const root = '/customers/' + customer.id;
  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadError(null);
    Promise.all([api(root + '/notes'), api('/customer-tags')])
      .then(([notesResponse, tagsResponse]) => {
        if (!live) return;
        setNotes(notesResponse?.notes ?? []);
        setTags(tagsResponse?.tags ?? []);
      })
      .catch((err) => live && setLoadError(err.message))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [root, attempt]);
  async function change(action) {
    setBusy(true); setProblem('');
    try { await action(); }
    catch (err) { setProblem(err.message); }
    finally { setBusy(false); }
  }
  const saveNote = () => change(async () => {
    const { note } = await api(root + '/notes' + (editing ? '/' + editing : ''), { method: editing ? 'PATCH' : 'POST', body: { text } });
    setNotes(list => editing ? list.map(n => n.id === note.id ? note : n) : [note, ...list]);
    setText(''); setEditing(null);
  });
  const manageTag = method => change(async () => {
    await api('/customer-tags' + (tagId ? '/' + tagId : ''), { method, ...(method !== 'DELETE' && { body: { name } }) });
    setTags((await api('/customer-tags')).tags); setName(''); setTagId(''); refresh();
  });
  if (loading || loadError) return (
    <section className="space-y-4">
      <h2 className="text-2xl">{tx('Staff notes and tags')}</h2>
      {loading ? <Spinner label={tx('Loading staff notes and tags')} /> : (
        <Alert
          tone="danger"
          title={tx('We could not load staff notes and tags')}
          action={
            <Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              {tx('Try again')}
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}
    </section>
  );
  return <section className="space-y-4">
    <h2 className="text-2xl">{tx('Staff notes and tags')}</h2>
    {problem && <p role="alert">{problem}</p>}
    {/* UI-09: the shared Checkbox, a 44 px row each, so the tags are easy to tap on a phone. */}
    <fieldset disabled={busy} className="flex flex-wrap gap-x-6"><legend>{tx('Customer tags')}</legend>
      {tags.length === 0 && (
        <EmptyState title={tx('No customer tags available')}>
          {tx('Available tags will appear here. {{value}}', { value: headOffice
            ? tx('Open Manage available tags to create one.')
            : tx('Ask head office to create a tag.') })}
        </EmptyState>
      )}
      {tags.map(t => <Checkbox key={t.id} label={t.name} checked={customer.tags.some(v => v.id === t.id)} onChange={e => {
        const method = e.target.checked ? 'PUT' : 'DELETE';
        change(async () => { await api(root + '/tags/' + t.id, { method }); refresh(); });
      }} />)}
    </fieldset>
    {headOffice && <details><summary>{tx('Manage available tags')}</summary><fieldset disabled={busy} className="flex flex-wrap items-end gap-2">
      <Select label={tx('Tag')} value={tagId} onChange={e => { setTagId(e.target.value); setName(tags.find(t => String(t.id) === e.target.value)?.name || ''); }} options={[{ value: '', label: tx('New tag') }, ...tags.map(t => ({ value: String(t.id), label: t.name }))]} />
      <Input label={tx('Name')} maxLength={60} value={name} onChange={e => setName(e.target.value)} />
      <Button disabled={!name.trim()} onClick={() => manageTag(tagId ? 'PATCH' : 'POST')}>{tx('Save tag')}</Button>
      {tagId && <Button variant="secondary" onClick={() => manageTag('DELETE')}>{tx('Delete tag')}</Button>}
    </fieldset></details>}
    <form className="space-y-2" onSubmit={e => { e.preventDefault(); saveNote(); }}>
      <Textarea label={editing ? tx('Edit note') : tx('Add note')} disabled={busy} required maxLength={1000} value={text} onChange={e => setText(e.target.value)} />
      <Button type="submit" disabled={busy || !text.trim()}>{tx('Save note')}</Button>
      {editing && <Button variant="secondary" disabled={busy} onClick={() => { setEditing(null); setText(''); }}>{tx('Cancel edit')}</Button>}
    </form>
    {notes.length ? <ol className="space-y-3">{notes.map(n => <li key={n.id}><strong>{n.author.fullName}</strong> · <time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString()}</time>
      <p className="whitespace-pre-wrap">{n.text}</p>{(admin || n.authorId === user.id) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setEditing(n.id); setText(n.text); }}>{tx('Edit note')}</Button>}
    </li>)}</ol> : (
      <EmptyState title={tx('No staff notes yet')}>
        {tx('Staff notes for this customer will appear here. Use Add note above to write one.')}
      </EmptyState>
    )}
  </section>;
}
