// M6 Documents: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
const service = require('./service');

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
};
