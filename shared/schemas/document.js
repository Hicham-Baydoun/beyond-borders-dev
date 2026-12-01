// Travel document schemas (M6), used by the upload route and the agent's upload form (FR-DOC-01).
// The file itself is checked by the server from its first bytes: PDF, JPG or PNG, at most 10 MB.
const { z } = require('zod');

const DOCUMENT_TYPES = [
  { value: 'E_TICKET', label: 'E-ticket' },
  { value: 'HOTEL_VOUCHER', label: 'Hotel voucher' },
  { value: 'TRANSFER_VOUCHER', label: 'Transfer voucher' },
  { value: 'OTHER', label: 'Other document' },
];
const DOCUMENT_MAX_MB = 10;

const documentUpload = z.object({
  reference: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, 'A booking reference has 6 letters or digits.'),
  docType: z.enum(
    DOCUMENT_TYPES.map((t) => t.value),
    { errorMap: () => ({ message: 'Choose the type of document.' }) },
  ),
});

module.exports = { documentUploadSchema: documentUpload, DOCUMENT_TYPES, DOCUMENT_MAX_MB };
