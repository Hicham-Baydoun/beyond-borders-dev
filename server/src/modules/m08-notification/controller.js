// M8 Notification: turns HTTP requests into service calls (the admin's view of the email outbox).
const { handle } = require('../../lib/http');
const service = require('./service');

module.exports = {
  list: handle(async (req, res) => {
    res.json({ emails: await service.listEmails(req.query) });
  }),

  channels: (_req, res) => res.json({ whatsapp: service.whatsappAvailable() }),

  resend: handle(async (req, res) => {
    const email = await service.resend(req.params.id);
    res.json({ email, message: email.status === 'SENT' ? 'Email sent.' : 'The email is waiting again; it is retried every 10 minutes for 24 hours.' });
  }),
};
