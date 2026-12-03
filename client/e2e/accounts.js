// Test-only staff accounts for the smoke suite, created by global-setup.js in the test database.
// E2E_ADMIN is a super admin (every branch); the branch administrator and the agent work in E2E_BRANCH.
export const E2E_BRANCH = { name: 'Smoke branch', city: 'Beirut' };
export const E2E_ADMIN = { name: 'Smoke Admin', email: 'smoke.admin@e2e.test', password: 'Smoke#2027', role: 'SUPER_ADMIN' };
export const E2E_BRANCH_ADMIN = { name: 'Smoke Branch Admin', email: 'smoke.branchadmin@e2e.test', password: 'Smoke#2027', role: 'ADMINISTRATOR' };
export const E2E_CUSTOMER = { name: 'Smoke Customer', email: 'smoke.customer@e2e.test', password: 'Smoke#2027' };
// A trip that always has a departure about two months ahead, for the booking flow.
export const E2E_TRIP = { destination: 'Smoke Island', country: 'Testland', title: 'Smoke Island Escape', price: 480 };
export const E2E_AGENT = { name: 'Smoke Agent', email: 'smoke.agent@e2e.test', password: 'Smoke#2027', role: 'AGENT' };
// UI-09 (KAN-134): a later departure of E2E_TRIP whose only place is held by this pending booking, so the trip page
// offers its waiting list; the booking also has a payment link with this known token, for /pay/:token.
export const E2E_FULL = { holder: { name: 'Smoke Full House', email: 'smoke.fullhouse@e2e.test' }, reference: 'FWZ9QH', payToken: 'smoke-pay-link-token-e2e-0001' };
// One customer per browser project for the waiting-list test: every project runs it at the same time, and a customer
// can be on a departure's list only once.
export const waitlistCustomer = (project) => ({
  name: `Smoke Waiting ${project}`,
  email: `smoke.waiting.${project}@e2e.test`,
  password: 'Smoke#2027',
});
// KAN-116: one customer per browser project whose language is Arabic (the account's language wins over the browser's).
export const arabicCustomer = (project) => ({
  name: `Smoke Arabic ${project}`,
  email: `smoke.arabic.${project}@e2e.test`,
  password: 'Smoke#2027',
});
