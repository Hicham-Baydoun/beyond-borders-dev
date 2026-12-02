// M6 Documents: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
const { notFound } = require('../../lib/errors');
const service = require('./service');
const invoiceLayout = require('./invoiceLayout');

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

  invoiceLayout: handle(async (_req, res) => res.json(await invoiceLayout.designerData())),

  saveInvoiceLayout: handle(async (req, res) => {
    const version = await invoiceLayout.save(req.body.layout, actor(req));
    res.json({ version, message: version.builtIn ? 'Invoices use the standard layout again.' : 'Layout saved. Every invoice prints with it from now on.' });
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
    if (!kept) throw notFound('Press Preview again to see the layout.');
    const buffer = await invoiceLayout.preview(kept.layout, kept.reference, req.user);
    res.removeHeader('Content-Security-Policy');
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="Invoice_preview.pdf"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(buffer);
  }),
};
