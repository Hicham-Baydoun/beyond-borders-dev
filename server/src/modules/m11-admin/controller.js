// M11 Administration and Audit: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
const service = require('./service');
const alerts = require('./alerts');

module.exports = {
  getSettings: handle(async (req, res) => {
    res.json({ settings: await service.getSettings() });
  }),
  updateSettings: handle(async (req, res) => {
    res.json({ settings: await service.updateSettings(req.body, actor(req)), message: 'Settings saved.' });
  }),
  // ---------- Alerts (ALERT-01, KAN-101) ----------
  listAlerts: handle(async (req, res) => {
    res.json({ alerts: await alerts.listAlerts(actor(req), req.query) });
  }),
  alertSummary: handle(async (req, res) => {
    res.json(await alerts.summary(actor(req)));
  }),
  handleAlert: handle(async (req, res) => {
    res.json({ alert: await alerts.markHandled(req.params.id, actor(req)), message: 'Marked as handled.' });
  }),

  // ---------- Branch expenses (BRN-05) ----------
  listExpenses: handle(async (req, res) => {
    res.json({ expenses: await service.listExpenses(actor(req), req.query) });
  }),
  addExpense: handle(async (req, res) => {
    res.status(201).json({ expense: await service.addExpense(actor(req), req.body), message: 'Expense added.' });
  }),
  updateExpense: handle(async (req, res) => {
    res.json({ expense: await service.updateExpense(req.params.id, req.body, actor(req)), message: 'Expense saved.' });
  }),
  deleteExpense: handle(async (req, res) => {
    await service.deleteExpense(req.params.id, actor(req));
    res.json({ message: 'Expense deleted.' });
  }),

  // ---------- Cancellation policy (FR-ADM-04) ----------
  getPolicy: handle(async (_req, res) => {
    res.json(await service.getPolicy());
  }),

  setPolicy: handle(async (req, res) => {
    const policy = await service.setPolicy(req.body.rules, actor(req));
    res.json({ ...policy, message: 'The new cancellation policy applies to bookings made from now on. Existing bookings keep their rules.' });
  }),

  // ---------- Audit log (FR-ADM-02): read only ----------
  listAudit: handle(async (req, res) => {
    res.json(await service.listAudit(req.query));
  }),

  // Changing or deleting an entry is never allowed: 405, whoever asks (TC-ADM-02-02).
  auditReadOnly: (_req, res) => {
    res.set('Allow', 'GET').status(405).json({ error: 'The audit log is read-only. Entries can never be changed or deleted.' });
  },

  // ---------- Maintenance notices (NFR-AVA-01) ----------
  upcomingMaintenance: handle(async (_req, res) => {
    res.json({ notices: await service.upcomingMaintenance() });
  }),

  listMaintenance: handle(async (_req, res) => {
    res.json({ notices: await service.listMaintenance() });
  }),

  scheduleMaintenance: handle(async (req, res) => {
    const notice = await service.scheduleMaintenance(req.body, actor(req));
    res.status(201).json({ notice, message: 'Maintenance announced. Every page shows the notice from now on.' });
  }),

  cancelMaintenance: handle(async (req, res) => {
    res.json({ notice: await service.cancelMaintenance(req.params.id) });
  }),

  recordActualMaintenance: handle(async (req, res) => {
    res.json(await service.recordActualMaintenance(req.params.id, req.body));
  }),
};
