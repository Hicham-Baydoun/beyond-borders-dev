// M6 Documents: database access. This module's table is travel_document (supplier files attached by agents).
// Invoices and itineraries are generated from the booking and are not stored as rows (see service.js).
const prisma = require('../../lib/prisma');

const withUploader = { uploadedBy: { select: { id: true, fullName: true } } };

const create = (data) => prisma.travelDocument.create({ data, include: withUploader });
const findById = (id) => prisma.travelDocument.findUnique({ where: { id }, include: withUploader });
const listForBooking = (bookingId) => prisma.travelDocument.findMany({ where: { bookingId }, include: withUploader, orderBy: { uploadedOn: 'asc' } });

module.exports = { create, findById, listForBooking };
