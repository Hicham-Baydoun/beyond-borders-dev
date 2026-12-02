import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { Badge, Button, Checkbox, Input, Select, Textarea } from '../../components/ui';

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
  const root = '/customers/' + customer.id;
  useEffect(() => {
    let live = true;
    Promise.all([api(root + '/notes'), api('/customer-tags')]).then(([n,t]) => {
      if (live) { setNotes(n.notes); setTags(t.tags); setLoading(false); }
    }).catch(e => live && setProblem(e.message));
    return () => { live = false; };
  }, [root]);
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
  return <section className="space-y-4">
    <h2 className="text-2xl">Staff notes and tags</h2>
    {problem && <p role="alert">{problem}</p>}
    {/* UI-09: the shared Checkbox, a 44 px row each, so the tags are easy to tap on a phone. */}
    <fieldset disabled={busy || loading} className="flex flex-wrap gap-x-6"><legend>Customer tags</legend>
      {tags.map(t => <Checkbox key={t.id} label={t.name} checked={customer.tags.some(v => v.id === t.id)} onChange={e => {
        const method = e.target.checked ? 'PUT' : 'DELETE';
        change(async () => { await api(root + '/tags/' + t.id, { method }); refresh(); });
      }} />)}
    </fieldset>
    {headOffice && <details><summary>Manage available tags</summary><fieldset disabled={busy || loading} className="flex flex-wrap items-end gap-2">
      <Select label="Tag" value={tagId} onChange={e => { setTagId(e.target.value); setName(tags.find(t => String(t.id) === e.target.value)?.name || ''); }} options={[{ value: '', label: 'New tag' }, ...tags.map(t => ({ value: String(t.id), label: t.name }))]} />
      <Input label="Name" maxLength={60} value={name} onChange={e => setName(e.target.value)} />
      <Button disabled={!name.trim()} onClick={() => manageTag(tagId ? 'PATCH' : 'POST')}>Save tag</Button>
      {tagId && <Button variant="secondary" onClick={() => manageTag('DELETE')}>Delete tag</Button>}
    </fieldset></details>}
    <form className="space-y-2" onSubmit={e => { e.preventDefault(); saveNote(); }}>
      <Textarea label={editing ? 'Edit note' : 'Add note'} disabled={busy || loading} required maxLength={1000} value={text} onChange={e => setText(e.target.value)} />
      <Button type="submit" disabled={busy || loading || !text.trim()}>Save note</Button>
      {editing && <Button variant="secondary" disabled={busy || loading} onClick={() => { setEditing(null); setText(''); }}>Cancel edit</Button>}
    </form>
    <ol className="space-y-3">{notes.map(n => <li key={n.id}><strong>{n.author.fullName}</strong> · <time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString()}</time>
      <p className="whitespace-pre-wrap">{n.text}</p>{(admin || n.authorId === user.id) && <Button size="sm" variant="ghost" disabled={busy || loading} onClick={() => { setEditing(n.id); setText(n.text); }}>Edit note</Button>}
    </li>)}</ol>
  </section>;
}
