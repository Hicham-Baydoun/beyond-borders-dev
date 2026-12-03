// NFR-PER-01 (KAN-70), TC-PER-01-02: 80 users searching while 20 users book and pay, for 10 minutes.
// Pass: search p(95) under 3 s; afterwards no departure has more places held or confirmed than its total
// (run perf/check_overbooking.sql against the load database).
//
//   k6 run -e BASE_URL=http://<server>:4000 -e WEBHOOK_SECRET=<the server's STRIPE_WEBHOOK_SECRET> perf/mixed_load.js
//
// The bookers log in as booker-1..100@load.test (password Load#2027, created by seed-load.js) and pay by sending the signed checkout.session.completed webhook, as Stripe would. To press on the
// row lock (FR-BKG-03), they all book the same few departures.
import http from 'k6/http';
import crypto from 'k6/crypto';
import { check, sleep } from 'k6';
import { randomSearch, userHeaders } from './search_load.js';

const BASE = __ENV.BASE_URL || 'http://localhost:4000';
const SECRET = __ENV.WEBHOOK_SECRET;
const DURATION = __ENV.DURATION || '10m';

export const options = {
  // A booker logs in once and keeps the session: k6 clears cookies before each iteration otherwise (401 from then on).
  noCookiesReset: true,
  scenarios: {
    searchers: { executor: 'constant-vus', vus: 80, duration: DURATION, exec: 'search' },
    bookers: { executor: 'constant-vus', vus: 20, duration: DURATION, exec: 'bookAndPay' },
  },
  thresholds: {
    'http_req_duration{name:search}': ['p(95)<3000'],
    'checks{kind:booking}': ['rate>0.95'],
  },
  summaryTrendStats: ['min', 'med', 'avg', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  if (!SECRET) throw new Error('Pass -e WEBHOOK_SECRET=... (the server under test signs payments with it).');
  const res = http.get(`${BASE}/api/v1/search?destination=Load%20Trip%201&sort=date`, { headers: { 'X-Forwarded-For': '10.255.255.254' } });
  return { departures: res.json('results').slice(0, 5).map((r) => r.departureId) };
}

export function search() {
  randomSearch();
  sleep(1 + Math.random() * 2);
}

function signedPayment(booking) {
  const payload = JSON.stringify({
    id: `evt_load_${booking.reference}`,
    object: 'event',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: `cs_load_${booking.reference}`,
        payment_status: 'paid',
        payment_intent: `pi_load_${booking.reference}`,
        amount_total: Math.round(Number(booking.totalPrice) * 100),
        currency: 'usd',
        metadata: { bookingReference: booking.reference },
      },
    },
  });
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.hmac('sha256', SECRET, `${t}.${payload}`, 'hex');
  return { payload, signature: `t=${t},v1=${v1}` };
}

let loggedIn = false;

export function bookAndPay(data) {
  const headers = { ...userHeaders(), 'Content-Type': 'application/json' };
  if (!loggedIn) {
    const email = `booker-${((__VU - 1) % 100) + 1}@load.test`;
    const login = http.post(`${BASE}/api/v1/auth/login`, JSON.stringify({ email, password: 'Load#2027' }), { headers });
    loggedIn = check(login, { 'booker logged in': (r) => r.status === 200 }, { kind: 'booking' });
    if (!loggedIn) return sleep(5);
  }
  const departureId = data.departures[Math.floor(Math.random() * data.departures.length)];
  const body = { departureId, travelers: [{ fullName: `Load Booker ${__VU}`, dateOfBirth: '1990-01-01', passportNo: `LB${100000 + __VU}`, passportExpiry: '2036-01-01' }] };
  const created = http.post(`${BASE}/api/v1/bookings`, JSON.stringify(body), { headers, tags: { name: 'book' } });
  // 409 "full" is a correct answer once the departure fills up; anything else is a failure.
  check(created, { 'booking created or departure full': (r) => r.status === 201 || r.status === 409 }, { kind: 'booking' });
  if (created.status === 201) {
    const { payload, signature } = signedPayment(created.json('booking'));
    const paid = http.post(`${BASE}/api/v1/payments/webhook`, payload, { headers: { ...headers, 'stripe-signature': signature }, tags: { name: 'webhook' } });
    check(paid, { 'payment recorded': (r) => r.status === 200 }, { kind: 'booking' });
  }
  sleep(2 + Math.random() * 3);
}
