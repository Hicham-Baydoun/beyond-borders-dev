const { z } = require('zod');
const prisma = require('../../lib/prisma');
const validate = require('../../middleware/validate');
const { actor, handle } = require('../../lib/http');
const { notFound, forbidden, conflict } = require('../../lib/errors');
const { emit, Events } = require('../../lib/eventBus');
const accounts = require('../m01-accounts/service');

const number = z.coerce.number().int().positive();
const params = names => validate({ params: z.object(Object.fromEntries(names.map(n => [n, number]))) });
const note = validate({ body: z.object({ text: z.string().trim().min(1).max(1000) }) });
const tag = validate({ body: z.object({ name: z.string().trim().min(1).max(60) }) });
const clock = require('../../lib/clock');
async function withAuthors(notes) {
  const staff = await accounts.staffNamesByIds([...new Set(notes.map(note => note.authorId))]);
  const authors = new Map(staff.map(user => [user.id, user]));
  return notes.map(note => ({ ...note, author: authors.get(note.authorId) }));
}
function audit(req, action) {
  emit(Events.CUSTOMER_CHANGED, { actor: actor(req), customerId: req.params.id, changes: { staffAnnotation: { to: action } } });
}

module.exports = function staffNotes(router, staff, admin) {
  router.get('/customer-tags', staff, handle(async (_req, res) => {
    res.json({ tags: await prisma.customerTag.findMany({ orderBy: { name: 'asc' } }) });
  }));
  async function saveTag(req, res) {
    try {
      const entry = req.params.tagId
        ? await prisma.customerTag.update({ where: { id: req.params.tagId }, data: req.body })
        : await prisma.customerTag.create({ data: req.body });
      res.status(req.params.tagId ? 200 : 201).json({ tag: entry });
    } catch (err) {
      if (err.code === 'P2002') throw conflict('A tag with this name already exists. Choose another name or select the existing tag.');
      if (err.code === 'P2025') throw notFound();
      throw err;
    }
  }
  router.post('/customer-tags', admin, tag, handle(saveTag));
  router.patch('/customer-tags/:tagId', admin, params(['tagId']), tag, handle(saveTag));
  router.delete('/customer-tags/:tagId', admin, params(['tagId']), handle(async (req, res) => {
    await prisma.customerTag.deleteMany({ where: { id: req.params.tagId } });
    res.sendStatus(204);
  }));
  router.get('/customers/:id/notes', staff, validate.id, handle(async (req, res) => {
    await accounts.getCustomerFor(req.user, req.params.id);
    const notes = await prisma.customerNote.findMany({ where: { customerId: req.params.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    res.json({ notes: await withAuthors(notes) });
  }));
  router.post('/customers/:id/notes', staff, validate.id, note, handle(async (req, res) => {
    await accounts.getCustomerFor(req.user, req.params.id);
    const entry = await prisma.customerNote.create({ data: { customerId: req.params.id, authorId: req.user.id, text: req.body.text, createdAt: clock.now() } });
    audit(req, 'note added');
    res.status(201).json({ note: (await withAuthors([entry]))[0] });
  }));
  router.patch('/customers/:id/notes/:noteId', staff, params(['id', 'noteId']), note, handle(async (req, res) => {
    await accounts.getCustomerFor(req.user, req.params.id);
    const entry = await prisma.customerNote.findFirst({ where: { id: req.params.noteId, customerId: req.params.id } });
    if (!entry) throw notFound();
    if (req.user.role === 'AGENT' && entry.authorId !== req.user.id) throw forbidden();
    const saved = await prisma.customerNote.update({ where: { id: entry.id }, data: { text: req.body.text } });
    audit(req, 'note edited');
    res.json({ note: (await withAuthors([saved]))[0] });
  }));
  const link = params(['id', 'tagId']);
  router.put('/customers/:id/tags/:tagId', staff, link, handle(async (req, res) => {
    await accounts.getCustomerFor(req.user, req.params.id);
    const data = { customerId: req.params.id, tagId: req.params.tagId };
    try { await prisma.customerTagLink.createMany({ data: [data], skipDuplicates: true }); }
    catch (err) { if (err.code === 'P2003') throw notFound(); throw err; }
    audit(req, 'tag assigned');
    res.sendStatus(204);
  }));
  router.delete('/customers/:id/tags/:tagId', staff, link, handle(async (req, res) => {
    await accounts.getCustomerFor(req.user, req.params.id);
    await prisma.customerTagLink.deleteMany({ where: { customerId: req.params.id, tagId: req.params.tagId } });
    audit(req, 'tag removed');
    res.sendStatus(204);
  }));
};
