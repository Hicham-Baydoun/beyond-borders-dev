// M6 Documents: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
const { notFound } = require('../../lib/errors');
const service = require('./service');
const invoiceLayout = require('./invoiceLayout');
const invoiceForms = require('./invoiceForms');
const { fieldCatalog } = require('./invoiceFields');

// Always a download, never shown inline, and never cached by shared caches.
function sendFile(res, { filename, mimeType = 'application/pdf', buffer }) {
  res.set({
    'Content-Type': mimeType,
    'Content-Disposition': `attachment; filename="${filename.replace(/[^\w.\- ]/g, '_')}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(buffer);
}

module.exports = {
  invoice: handle(async (req, res) => sendFile(res, await service.generated('invoice', req.params.ref, req.user))),
  itinerary: handle(async (req, res) => sendFile(res, await service.generated('itinerary', req.params.ref, req.user))),

  attach: handle(async (req, res) => {
    const document = await service.attach(actor(req), req.body, req.file);
    res.status(201).json({ document, message: 'Document attached. The customer gets an email with a link to the booking.' });
  }),

  download: handle(async (req, res) => sendFile(res, await service.download(req.params.id, req.user))),

  invoiceForms: handle(async (req, res) => res.json(await invoiceForms.overview(actor(req)))),
  invoiceFields: handle(async (_req, res) => res.json({ entities: fieldCatalog() })),
  invoiceForm: handle(async (req, res) => res.json({ form: await invoiceForms.getForm(req.params.id) })),

  createInvoiceForm: handle(async (req, res) => {
    const form = await invoiceForms.createForm(req.body, actor(req));
    res.status(201).json({ form, message: `"${form.name}" is saved. Assign it to branches on the forms page.` });
  }),

  updateInvoiceForm: handle(async (req, res) => {
    const form = await invoiceForms.updateForm(req.params.id, req.body, actor(req));
    const using = form.branchIds.length + (form.isDefault ? ' and the default' : '');
    res.json({ form, message: form.branchIds.length || form.isDefault ? `"${form.name}" is saved. Branches using it (${using}) print with it now.` : `"${form.name}" is saved.` });
  }),

  deleteInvoiceForm: handle(async (req, res) => {
    await invoiceForms.deleteForm(req.params.id, actor(req));
    res.json({ message: 'Form deleted. Its branches print with the default form now.' });
  }),

  setDefaultInvoiceForm: handle(async (req, res) => {
    await invoiceForms.setDefault(req.body.formId, actor(req));
    res.json({ message: req.body.formId ? 'Default form saved.' : 'No default form: branches without a form print the standard invoice.' });
  }),

  assignInvoiceForm: handle(async (req, res) => {
    await invoiceForms.assign(req.params.branchId, req.body.formId, actor(req));
    res.json({ message: req.body.formId ? 'The branch prints with this form now.' : 'The branch prints with the default form now.' });
  }),

  // The preview is checked now (bad fields, unknown booking), kept in the session, and printed by the GET below.
  keepInvoicePreview: handle(async (req, res) => {
    const { layout, reference } = req.body;
    await invoiceLayout.preview(layout, reference || null, req.user);
    req.session.invoicePreview = { layout, reference: reference || null };
    res.sendStatus(204);
  }),

  // Inline, so the designer shows it in a frame. A PDF has no scripts, so the page's content policy is not needed
  // (it would stop the browser's PDF viewer).
  invoicePreview: handle(async (req, res) => {
    const kept = req.session.invoicePreview;
    if (!kept) throw notFound('Press Preview again to see the form.');
    const buffer = await invoiceLayout.preview(kept.layout, kept.reference, req.user);
    res.removeHeader('Content-Security-Policy');
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="Invoice_preview.pdf"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(buffer);
  }),
};
