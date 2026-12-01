// CSRF protection (middleware/csrfProtection.js): a request that changes something must come from this site.
const request = require('supertest');
const { csrfProtection } = require('../../src/middleware/csrfProtection');

// 'pass' when the request goes on to the route, otherwise the status it was refused with.
function check(method, headers) {
  const req = { method, get: (name) => headers[name.toLowerCase()] };
  let status = null;
  const res = { status: (code) => ((status = code), res), json: () => res };
  let passed = false;
  csrfProtection(req, res, () => (passed = true));
  return passed ? 'pass' : status;
}

test('a change asked for by another website is refused', () => {
  expect(check('POST', { 'sec-fetch-site': 'cross-site' })).toBe(403);
  expect(check('DELETE', { 'sec-fetch-site': 'same-site' })).toBe(403);
  expect(check('POST', { origin: 'https://evil.example', host: 'bbtravel.example' })).toBe(403);
  expect(check('PATCH', { origin: 'not a web address', host: 'bbtravel.example' })).toBe(403);
});

test('a change from this site passes', () => {
  expect(check('POST', { 'sec-fetch-site': 'same-origin' })).toBe('pass');
  expect(check('PUT', { origin: 'https://bbtravel.example', host: 'bbtravel.example' })).toBe('pass');
});

test('reads, and server-to-server requests without browser headers (the Stripe webhook), pass', () => {
  expect(check('GET', { 'sec-fetch-site': 'cross-site' })).toBe('pass');
  expect(check('POST', {})).toBe('pass');
});

test('the app refuses a cross-site change before any route runs', async () => {
  const { createApp } = require('../../src/app');
  const app = createApp();
  const res = await request(app).post('/api/v1/auth/logout').set('Sec-Fetch-Site', 'cross-site');
  expect(res.status).toBe(403);
  expect(res.body.error).toMatch(/another website/);
  await request(app).post('/api/v1/auth/logout').set('Sec-Fetch-Site', 'same-origin').expect(204);
});
