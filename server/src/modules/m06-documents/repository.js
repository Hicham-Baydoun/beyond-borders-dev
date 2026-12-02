// M6 Documents: database access. This module's tables are travel_document (supplier files attached by agents) and
// invoice_layout (the invoice layout versions head office designs). Invoices and itineraries are generated from the
// booking and are not stored as rows (see service.js).
const { Prisma } = require('@prisma/client');
const prisma = require('../../lib/prisma');

const withUploader = { uploadedBy: { select: { id: true, fullName: true } } };

const create = (data) => prisma.travelDocument.create({ data, include: withUploader });
const findById = (id) => prisma.travelDocument.findUnique({ where: { id }, include: withUploader });
const listForBooking = (bookingId) => prisma.travelDocument.findMany({ where: { bookingId }, include: withUploader, orderBy: { uploadedOn: 'asc' } });

// Invoice layouts: the newest version prints.
const latestInvoiceLayout = () => prisma.invoiceLayout.findFirst({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
const invoiceLayoutHistory = (take) => prisma.invoiceLayout.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take, select: { id: true, layout: true, createdAt: true, createdByName: true } });
const latestDesignedInvoiceLayout = () =>
  prisma.invoiceLayout.findFirst({ where: { NOT: { layout: { equals: Prisma.DbNull } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
const createInvoiceLayout = ({ layout, createdById, createdByName }) =>
  prisma.invoiceLayout.create({ data: { layout: layout ?? Prisma.DbNull, createdById, createdByName } });

module.exports = { create, findById, listForBooking, latestInvoiceLayout, latestDesignedInvoiceLayout, invoiceLayoutHistory, createInvoiceLayout };
