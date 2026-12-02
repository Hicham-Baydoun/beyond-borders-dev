// Payment schemas (M5), used by the server routes and the agent's payment forms.
// The amount must equal what is due (FR-PAY-02, no deposits): the server compares it with the booking.
const { z } = require('zod');
const { isoDateSchema, moneySchema } = require('./catalog');

const OFFICE_METHODS = ['CASH', 'BANK_TRANSFER'];
const RECEIPT_REQUIRED = { CASH: 'Receipt number is required.', BANK_TRANSFER: 'Transfer number is required.' };

const receiptNo = z.string().trim().max(60, 'Keep the number under 60 characters.').optional();

// FR-PAY-04: an agent records a cash or bank-transfer payment.
const officePayment = z
  .object({
    reference: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, 'A booking reference has 6 letters or digits.'),
    amount: moneySchema('Enter the amount received.'),
    method: z.enum(OFFICE_METHODS, { errorMap: () => ({ message: 'Choose Cash or Bank transfer.' }) }),
    paidOn: isoDateSchema('Enter the date the money was received.'),
    receiptNo,
  })
  .superRefine((v, ctx) => {
    if (!v.receiptNo) ctx.addIssue({ code: 'custom', path: ['receiptNo'], message: RECEIPT_REQUIRED[v.method] ?? RECEIPT_REQUIRED.CASH });
  });

// FR-PAY-06: an agent confirms a cash or transfer refund was paid. The amount is the one the policy calculated;
// the form shows it read-only and the server refuses any other value.
const refundComplete = z.object({
  paidOn: isoDateSchema('Enter the date the refund was paid.'),
  receiptNo: z.string({ required_error: 'Receipt number is required.' }).trim().min(1, 'Receipt number is required.').max(60),
  amount: moneySchema('Enter the refund amount.').optional(),
});

// ---------- Card form (CARD_PAYMENTS=demo) ----------
// The customer types the card on our own page. The server checks it again and records the payment; no money moves
// and the number is never stored (only the brand and the last 4 digits).

const cardDigits = (s) => String(s ?? '').replace(/[\s-]/g, '');

// The Luhn check every real card number passes, so a typing mistake is caught before sending.
function luhnValid(number) {
  if (!/^\d+$/.test(number)) return false;
  let sum = 0;
  [...number].reverse().forEach((c, i) => {
    let d = Number(c);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  });
  return sum % 10 === 0;
}

// The brand from the first digits; 'Card' when unknown. American Express has 15 digits and a 4-digit code.
function cardBrand(number) {
  const n = cardDigits(number);
  const first4 = Number(n.slice(0, 4));
  if (/^4/.test(n)) return 'Visa';
  if (/^5[1-5]/.test(n) || (first4 >= 2221 && first4 <= 2720)) return 'Mastercard';
  if (/^3[47]/.test(n)) return 'American Express';
  return 'Card';
}

// "MM/YY" -> { month, year } (year with 4 digits), or null.
function parseExpiry(expiry) {
  const m = /^(0[1-9]|1[0-2])\s*\/\s*(\d{2})$/.exec(String(expiry ?? '').trim());
  return m ? { month: Number(m[1]), year: 2000 + Number(m[2]) } : null;
}

// A card works until the end of its expiry month. today: 'YYYY-MM-DD'.
function cardExpired(expiry, today) {
  const e = parseExpiry(expiry);
  if (!e) return true;
  const [year, month] = today.split('-').map(Number);
  return e.year < year || (e.year === year && e.month < month);
}

const cardFields = {
  cardholder: z.string({ required_error: 'Enter the name on the card.' }).trim().min(2, 'Enter the name on the card.').max(80, 'Keep the name under 80 characters.'),
  cardNumber: z
    .string({ required_error: 'Enter the card number.' })
    .transform(cardDigits)
    .pipe(z.string().regex(/^\d{13,19}$/, 'Enter the 13 to 19 digits of the card number.').refine(luhnValid, 'This card number is not valid. Check it and try again.')),
  expiry: z.string({ required_error: 'Enter the expiry date.' }).trim().regex(/^(0[1-9]|1[0-2])\s*\/\s*\d{2}$/, 'Enter the expiry date as MM/YY, for example 08/29.'),
  cvc: z.string({ required_error: 'Enter the security code.' }).trim().regex(/^\d{3,4}$/, 'Enter the 3 or 4 digit security code.'),
};

const cvcLengthRule = (v, ctx) => {
  const want = cardBrand(v.cardNumber) === 'American Express' ? 4 : 3;
  if (v.cvc && v.cvc.length !== want) ctx.addIssue({ code: 'custom', path: ['cvc'], message: `The security code on this card has ${want} digits.` });
};

// The form and POST /pay/:token/card (the token names the booking).
const cardDetails = z.object(cardFields).superRefine(cvcLengthRule);
// POST /payments/card: the customer's own booking.
const cardPayment = z
  .object({ reference: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, 'A booking reference has 6 letters or digits.'), ...cardFields })
  .superRefine(cvcLengthRule);

// ---------- Cash at a branch, confirmed with a one-time code ----------
// The customer chooses the branch; a staff member there takes the cash, gets a 6-digit code and types it on the
// customer's screen.

const reference = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, 'A booking reference has 6 letters or digits.');
// branchId: the branch the customer will pay at (ignored for an agent's booking: it is paid at its own branch).
const cashRequest = z.object({ reference, branchId: z.coerce.number({ invalid_type_error: 'Choose the branch where you will pay.' }).int().positive('Choose the branch where you will pay.').optional() });
// The code form on the customer's screen (the staff member types it).
const cashCode = z.object({
  cashCode: z.string({ required_error: 'Enter the 6-digit code.' }).trim().regex(/^\d{6}$/, 'The code has 6 digits.'),
});
const cashConfirm = cashCode.extend({ reference });

module.exports = {
  officePaymentSchema: officePayment,
  refundCompleteSchema: refundComplete,
  cashRequestSchema: cashRequest,
  cashCodeSchema: cashCode,
  cashConfirmSchema: cashConfirm,
  cardDetailsSchema: cardDetails,
  cardPaymentSchema: cardPayment,
  cardBrand,
  cardDigits,
  cardExpired,
  luhnValid,
  OFFICE_METHODS,
};
