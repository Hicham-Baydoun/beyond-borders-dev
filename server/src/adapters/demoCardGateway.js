// Demo card gateway (CARD_PAYMENTS=demo). BBTMS is a university project: card payments are checked and recorded in
// the database like real ones, but no money moves. It answers like a gateway would, so the payment module treats a
// demo payment and a Stripe payment the same way (one PAYMENT row, method CARD, the gateway's id in gatewayTxnId).
//
// Test cards, like Stripe's: any valid number is accepted, except
//   4000 0000 0000 0002  declined
//   4000 0000 0000 9995  declined, insufficient funds
// The card number arrives only as an argument; it is never stored or logged.
const crypto = require('crypto');

const PREFIX = 'demo_';
const DECLINED = {
  4000000000000002: 'Your card was declined. Try another card.',
  4000000000009995: 'Your card has insufficient funds. Try another card.',
};

const newId = (kind) => `${PREFIX}${kind}_${crypto.randomBytes(12).toString('hex')}`;

// Returns { status: 'succeeded', id } or { status: 'declined', message }.
function charge({ cardNumber }) {
  const declined = DECLINED[cardNumber];
  if (declined) return { status: 'declined', message: declined };
  return { status: 'succeeded', id: newId('pi') };
}

// The same answer as the Stripe adapter's refund(): { id, status }. A demo refund always succeeds at once.
async function refund() {
  return { id: newId('re'), status: 'succeeded' };
}

// True for a payment this gateway made, so its refund comes back here and not to Stripe.
const isDemoPayment = (gatewayTxnId) => typeof gatewayTxnId === 'string' && gatewayTxnId.startsWith(PREFIX);

module.exports = { charge, refund, isDemoPayment };
