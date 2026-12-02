// ENH-12 (KAN-117): WhatsApp messages through Meta's WhatsApp Cloud API. Only the M8 outbox calls it, so messages get
// the outbox's retries and dedupe keys. WhatsApp only delivers templates approved by Meta beforehand
// (docs/operations/whatsapp.md); their parameters are names, references, dates and links, never passport numbers
// or files.
// Tests: messages are kept in memory (whatsapp.sent) instead of being sent.
const env = require('../config/env');

const GRAPH = 'https://graph.facebook.com/v21.0';
const sent = [];

// Switched on, with both keys. Customers must also have opted in (customer.whatsappOptIn).
const isConfigured = (e = env) => Boolean(e.WHATSAPP_ENABLED && e.WHATSAPP_TOKEN && e.WHATSAPP_PHONE_NUMBER_ID);

// A phone number in international format, digits only, as WhatsApp wants it ("+961 70 123 456" -> "96170123456").
// Written with "+" or "00" in front, it already has its country code: kept as it is (7 to 15 digits, the E.164 sizes;
// some countries have short numbers, such as Greenland's +299 55 52 99). Without either, a local number of 8 digits
// or fewer (after dropping a leading 0) is taken as Lebanese (961). Returns null when nothing usable is left.
const DEFAULT_COUNTRY_CODE = '961';
function internationalNumber(phone) {
  const written = String(phone ?? '').trim();
  let digits = written.replace(/\D/g, '');
  if (written.startsWith('+') || digits.startsWith('00')) {
    if (digits.startsWith('00')) digits = digits.slice(2);
    return digits.length >= 7 && digits.length <= 15 && !digits.startsWith('0') ? digits : null;
  }
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length > 0 && digits.length <= 8) digits = DEFAULT_COUNTRY_CODE + digits;
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

// The Cloud API request for one template message. params: the template's {{1}}, {{2}}... in order.
const requestBody = ({ to, template, params }, e = env) => ({
  messaging_product: 'whatsapp',
  to,
  type: 'template',
  template: {
    name: template,
    language: { code: e.WHATSAPP_TEMPLATE_LANGUAGE },
    components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: String(text) })) }],
  },
});

// Throws with Meta's reason when the message is refused; the reason never holds the token.
async function sendThroughCloudApi(message, e = env, fetchImpl = fetch) {
  const res = await fetchImpl(`${GRAPH}/${e.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${e.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody(message, e)),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) return;
  const body = await res.text();
  let reason = null;
  try {
    reason = JSON.parse(body)?.error?.message ?? null;
  } catch {
    // not Meta's JSON error
  }
  throw Object.assign(new Error(reason ?? `HTTP ${res.status}`), { code: 'EWHATSAPP' });
}

// Never throws (like mailer.send): false makes the outbox try again later.
async function send(message) {
  if (env.NODE_ENV === 'test') {
    sent.push(message);
    return true;
  }
  try {
    await sendThroughCloudApi(message);
    return true;
  } catch (err) {
    console.error('WhatsApp message could not be sent', { template: message.template, code: err?.code ?? err?.cause?.code, reason: err?.message });
    return false;
  }
}

module.exports = { send, sent, isConfigured, internationalNumber, requestBody, sendThroughCloudApi };
