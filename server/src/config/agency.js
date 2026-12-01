// The agency's details, printed on invoices and itineraries (FR-PAY-05) and in emails (M8).
// Each can be set in server/.env; the defaults are placeholders for development and the course demo.
const env = process.env;

module.exports = Object.freeze({
  name: env.AGENCY_NAME || 'Beyond Borders Travel',
  address: env.AGENCY_ADDRESS || 'Hamra Street, Beirut, Lebanon',
  phone: env.AGENCY_PHONE || '+961 1 000 000',
  email: env.AGENCY_EMAIL || 'hello@beyondborders.travel',
});
