// Invoice forms (/admin/invoice-forms, super admins only). Head office designs named forms and chooses which branch
// prints with which:
//   - a booking made at a branch prints with that branch's form;
//   - an online booking prints with the form of the customer's branch;
//   - anything else (a branch with no form, a customer with no branch) prints with the default form;
//   - with no default form, the built-in invoice (as before forms existed).
// Branch staff never see this page: their branch's invoices simply print with the form head office gave it.
const accounts = require('../m01-accounts/service');
const bookings = require('../m04-booking/service');
const { Events, emit } = require('../../lib/eventBus');
const { conflict, notFound } = require('../../lib/errors');
const fields = require('./invoiceFields');
const { assertKnownFields, print } = require('./invoiceLayout');
const repo = require('./repository');

const MSG = {
  notFound: 'We could not find this form. Refresh the page and try again.',
  duplicate: 'A form with this name already exists. Choose another name.',
  branchNotFound: 'We could not find this branch. Refresh the page and try again.',
};

const formDto = (f) => ({
  id: f.id,
  name: f.name,
  isDefault: f.isDefault,
  createdAt: f.createdAt,
  updatedAt: f.updatedAt,
  updatedBy: f.updatedByName,
  branchIds: (f.branches ?? []).map((b) => b.branchId),
  ...(f.layout && { layout: f.layout }),
});
const changed = (actor, payload) => emit(Events.INVOICE_FORM_CHANGED, { actor, ...payload });
const onDuplicate = (err) => {
  if (err.code === 'P2002') throw conflict(MSG.duplicate, { name: [MSG.duplicate] });
  throw err;
};

// The forms (without their layouts) and every branch with the form it prints with (null: the default).
async function overview(actor) {
  const [forms, branches, assigned] = await Promise.all([repo.listInvoiceForms(), accounts.listBranches(actor), repo.branchInvoiceForms()]);
  const formOf = new Map(assigned.map((a) => [a.branchId, a.formId]));
  return {
    forms: forms.map(formDto),
    branches: branches.map((b) => ({ id: b.id, name: b.name, city: b.city, active: b.active, formId: formOf.get(b.id) ?? null })),
  };
}

async function getForm(id) {
  const f = await repo.findInvoiceForm(id);
  if (!f) throw notFound(MSG.notFound);
  return formDto(f);
}

async function createForm({ name, layout }, actor) {
  assertKnownFields(layout);
  const f = await repo.createInvoiceForm({ name, layout, updatedById: actor.id, updatedByName: actor.name }).catch(onDuplicate);
  changed(actor, { entity: 'invoice_form', entityId: f.id, change: 'created', name, elements: layout.elements.length });
  return getForm(f.id);
}

async function updateForm(id, { name, layout }, actor) {
  const before = await getForm(id);
  if (layout) assertKnownFields(layout);
  await repo
    .updateInvoiceForm(id, { ...(name !== undefined && { name }), ...(layout && { layout }), updatedById: actor.id, updatedByName: actor.name })
    .catch(onDuplicate);
  changed(actor, { entity: 'invoice_form', entityId: id, change: 'changed', name: name ?? before.name, ...(name && name !== before.name && { renamedFrom: before.name }), ...(layout && { elements: layout.elements.length }) });
  return getForm(id);
}

// Its branches go back to the default form.
async function deleteForm(id, actor) {
  const f = await getForm(id);
  await repo.deleteInvoiceForm(id);
  changed(actor, { entity: 'invoice_form', entityId: id, change: 'deleted', name: f.name, branchIds: f.branchIds, wasDefault: f.isDefault });
}

// formId null: no default form (unassigned branches print the built-in invoice).
async function setDefault(formId, actor) {
  const f = formId ? await getForm(formId) : null;
  await repo.setDefaultInvoiceForm(formId);
  changed(actor, { entity: 'invoice_form', entityId: formId, change: f ? 'made default' : 'no default form', name: f?.name ?? null });
}

// formId null: the branch prints with the default form.
async function assign(branchId, formId, actor) {
  const branch = (await accounts.listBranches(actor)).find((b) => b.id === branchId);
  if (!branch) throw notFound(MSG.branchNotFound);
  const f = formId ? await getForm(formId) : null;
  await repo.assignInvoiceForm(branchId, formId);
  changed(actor, { entity: 'branch', entityId: branchId, change: 'invoice form', branch: branch.name, formId, name: f?.name ?? null });
}

// A booking's invoice printed with its form, or null when the built-in invoice applies (no form for it).
async function invoiceWithForm(bookingId) {
  if (!(await repo.anyInvoiceForm())) return null;
  const record = await bookings.invoiceRecord(bookingId, fields.invoiceSelect());
  const form = await repo.formForBranch(record.branchId ?? record.customer?.branchId ?? null);
  return form ? print(form.layout, record) : null;
}

module.exports = { overview, getForm, createForm, updateForm, deleteForm, setDefault, assign, invoiceWithForm, MSG };
