// M6 Documents: database access. This module's tables are travel_document (supplier files attached by agents),
// invoice_form (the invoice forms head office designs) and branch_invoice_form (which branch prints with which form).
// Invoices and itineraries are generated from the booking and are not stored as rows (see service.js).
const prisma = require('../../lib/prisma');

const withUploader = { uploadedBy: { select: { id: true, fullName: true } } };

const create = (data) => prisma.travelDocument.create({ data, include: withUploader });
const findById = (id) => prisma.travelDocument.findUnique({ where: { id }, include: withUploader });
const listForBooking = (bookingId) => prisma.travelDocument.findMany({ where: { bookingId }, include: withUploader, orderBy: { uploadedOn: 'asc' } });

// ---------- Invoice forms and the branch each one prints for ----------

const withBranches = { branches: { select: { branchId: true } } };
const listInvoiceForms = () =>
  prisma.invoiceForm.findMany({ select: { id: true, name: true, isDefault: true, createdAt: true, updatedAt: true, updatedByName: true, ...withBranches }, orderBy: { name: 'asc' } });
const findInvoiceForm = (id) => prisma.invoiceForm.findUnique({ where: { id }, include: withBranches });
const anyInvoiceForm = async () => (await prisma.invoiceForm.count()) > 0;
const createInvoiceForm = (data) => prisma.invoiceForm.create({ data });
const updateInvoiceForm = (id, data) => prisma.invoiceForm.update({ where: { id }, data });
const deleteInvoiceForm = (id) => prisma.invoiceForm.delete({ where: { id } }); // its branch rows go too (cascade)
// One default at most: the old one is switched off in the same transaction (and a partial unique index guards it).
const setDefaultInvoiceForm = (id) =>
  prisma.$transaction([
    prisma.invoiceForm.updateMany({ where: { isDefault: true, ...(id && { id: { not: id } }) }, data: { isDefault: false } }),
    ...(id ? [prisma.invoiceForm.update({ where: { id }, data: { isDefault: true } })] : []),
  ]);
const branchInvoiceForms = () => prisma.branchInvoiceForm.findMany();
// formId null: the branch goes back to the default form.
const assignInvoiceForm = (branchId, formId) =>
  formId
    ? prisma.branchInvoiceForm.upsert({ where: { branchId }, create: { branchId, formId }, update: { formId } })
    : prisma.branchInvoiceForm.deleteMany({ where: { branchId } });
// The form a branch prints with: its own, otherwise the default one (null: the built-in invoice).
async function formForBranch(branchId) {
  if (branchId) {
    const own = await prisma.branchInvoiceForm.findUnique({ where: { branchId }, include: { form: true } });
    if (own) return own.form;
  }
  return prisma.invoiceForm.findFirst({ where: { isDefault: true } });
}

module.exports = {
  create,
  findById,
  listForBooking,
  listInvoiceForms,
  findInvoiceForm,
  anyInvoiceForm,
  createInvoiceForm,
  updateInvoiceForm,
  deleteInvoiceForm,
  setDefaultInvoiceForm,
  branchInvoiceForms,
  assignInvoiceForm,
  formForBranch,
};
