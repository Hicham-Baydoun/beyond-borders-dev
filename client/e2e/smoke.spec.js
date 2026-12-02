// Smoke suite (NFR-COM-01, KAN-77) and the 360 px rule (KAN-84):
// every page opens on every engine, and on a 360 px phone nothing scrolls sideways.
// When a module ships a page (search, package details, booking, My bookings), add it to PUBLIC_PAGES
// or STAFF_PAGES; the booking flow up to the payment redirect is added with M4/M5.
import { createHash, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { E2E_ADMIN, E2E_AGENT, E2E_BRANCH, E2E_BRANCH_ADMIN, E2E_CUSTOMER, E2E_FULL, E2E_TRIP, waitlistCustomer } from './accounts.js';

const PUBLIC_PAGES = [
  { path: '/', heading: null }, // the home page heading animates; checked separately below
  { path: '/login', heading: 'Welcome back' },
  { path: '/register', heading: /Create/i },
  { path: '/forgot-password', heading: 'Forgot your password?' },
  { path: '/reset-password', heading: 'Choose a new password' },
  { path: '/search', heading: 'Explore trips' },
  { path: '/credits', heading: /credits/i },
  { path: '/no-such-page', heading: 'This page went off the map' },
];

const STAFF_PAGES = [
  { path: '/admin', heading: /Good (morning|afternoon|evening)/ },
  { path: '/admin/branches', heading: 'Branches' },
  { path: '/admin/catalog', heading: 'Catalog' },
  { path: '/admin/staff', heading: 'Staff accounts' },
  { path: '/admin/maintenance', heading: 'Planned maintenance' },
  { path: '/agent/customers', heading: 'Customers' },
  { path: '/agent/bookings', heading: 'Bookings' },
  { path: '/agent/bookings/new', heading: 'New booking' },
  { path: '/agent/payments', heading: 'Refunds' },
  { path: '/admin/audit', heading: 'Audit log' },
  { path: '/admin/emails', heading: 'Email outbox' },
  { path: '/admin/cancellation-policy', heading: 'Cancellation rules' },
  { path: '/admin/expenses', heading: 'Expenses' },
  { path: '/admin/reports', heading: 'Reports' },
  { path: '/admin/alerts', heading: 'Alerts' },
  { path: '/admin/reviews', heading: 'Reviews' },
  { path: '/admin/promo-codes', heading: 'Promo codes' },
  { path: '/admin/settings', heading: 'Settings' },
  { path: '/search?sort=price_asc', heading: 'Explore trips' },
  { path: '/pay/done?ref=K7P2QX', heading: 'Thank you' },
];

// The page must not be wider than the window (staff tables scroll inside their own box instead).
async function expectNoSidewaysScroll(page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `page is ${scrollWidth}px wide in a ${innerWidth}px window`).toBeLessThanOrEqual(innerWidth);
}

// KAN-84 (UI-09): on the 360 px phone projects, every button, link and tick box row in `area` is at least 44 px high.
const TAP_TARGETS = 'button:visible, a[href]:visible, summary:visible, label:has(input[type="checkbox"]):visible';
async function expectTouchTargets(area, testInfo) {
  if (!testInfo.project.name.startsWith('mobile-360')) return;
  const small = await area.locator(TAP_TARGETS).evaluateAll((els) =>
    els
      .map((e) => ({ name: (e.textContent.trim() || e.getAttribute('aria-label') || e.tagName).slice(0, 40), h: e.getBoundingClientRect().height }))
      .filter(({ h }) => h < 43.5) // 44 px, give or take sub-pixel rounding
      .map(({ name, h }) => `${name} (${Math.round(h)} px)`),
  );
  expect(small, 'buttons and links lower than 44 px').toEqual([]);
}

// Screenshots for a PR (the template asks for 360 px ones): off unless E2E_SCREENSHOTS names a folder, for example
//   E2E_SCREENSHOTS=../docs/test-results/ui-09 npx playwright test -g "new pages" --project=mobile-360
async function snap(page, testInfo, name) {
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/${name}-${testInfo.project.name}.png`, fullPage: true });
}

// Logs in and lands where that account starts (customers on My bookings).
async function logInCustomer(page, account) {
  await logIn(page, account);
  await expect(page).toHaveURL(/\/my-bookings$/);
}

// The trip page of the smoke trip, from search.
async function openSmokeTrip(page) {
  await page.goto(`/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`);
  await page.getByRole('link', { name: new RegExp(E2E_TRIP.title) }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: E2E_TRIP.title })).toBeVisible();
}

async function logIn(page, account) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(account.email);
  await page.locator('input[type="password"]').fill(account.password);
  let recovery;
  if (['SUPER_ADMIN', 'ADMINISTRATOR'].includes(account.role)) {
    const url = process.env.E2E_DATABASE_URL || 'postgresql://bbtms:bbtms@localhost:5432/bbtms_test';
    if (!/(_test|test)$/.test(new URL(url).pathname) || /neon\.tech/.test(url)) throw new Error('Staff smoke credentials require a test database.');
    const db = new PrismaClient({ datasources: { db: { url } } });
    recovery = randomBytes(10).toString('hex').toUpperCase();
    try { await db.staffUser.update({ where: { email: account.email }, data: { mfaRecovery: { push: createHash('sha256').update(recovery).digest('hex') } } }); }
    finally { await db.$disconnect(); }
  }
  await page.getByRole('button', { name: 'Log in' }).click();
  if (recovery) {
    await page.getByLabel('Verification code').fill(recovery);
    await page.getByRole('button', { name: 'Verify code' }).click();
  }
}

test.describe('public pages', () => {
  for (const { path, heading } of PUBLIC_PAGES) {
    test(`${path} opens without sideways scrolling`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      if (heading) await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expectNoSidewaysScroll(page);
      expect(errors, 'JavaScript errors on the page').toEqual([]);
    });
  }

  test('home page shows the brand and the way in', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('forgot password answers the same for any email (FR-ACC-05)', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByLabel('Email').fill(`nobody-${Date.now()}@example.com`);
    await page.getByRole('button', { name: 'Send me a link' }).click();
    await expect(page.getByText('Check your inbox')).toBeVisible();
  });
});

  test('the show password button makes the typed password readable (UI-05)', async ({ page }) => {
    await page.goto('/login');
    const password = page.locator('input[name="password"]');
    await password.fill('Secret-123');
    await expect(password).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(password).toHaveValue('Secret-123');
    await expect(page.getByRole('button', { name: 'Hide password' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Hide password' }).click();
    await expect(password).toHaveAttribute('type', 'password');
  });

test.describe('staff area', () => {
  test('super admin logs in, lands on the dashboard and every built page fits the screen', async ({ page }) => {
    test.slow(); // opens every staff page; on a busy CI machine Firefox needs more than 30 s
    await logIn(page, E2E_ADMIN);
    await expect(page).toHaveURL(/\/admin$/);
    // Head office figures: company money and the branch table.
    await expect(page.getByRole('heading', { name: 'Head office overview' })).toBeVisible();
    await expect(page.getByText('Sales minus refunds')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Branches compared' })).toBeVisible();
    for (const { path, heading } of STAFF_PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expectNoSidewaysScroll(page);
    }
    // The staff table is there and holds the logged-in super admin.
    await page.goto('/admin/staff');
    await expect(page.getByRole('table', { name: 'Staff accounts' })).toBeVisible();
    await expect(page.getByRole('cell', { name: new RegExp(E2E_ADMIN.email) })).toBeVisible();
  });

  test('a branch administrator sees only their branch and cannot open Branches', async ({ page }) => {
    await logIn(page, E2E_BRANCH_ADMIN);
    await expect(page).toHaveURL(/\/admin$/);
    // Their branch only: its own money and profit (BRN-04), but no table comparing branches.
    await expect(page.getByRole('heading', { name: `${E2E_BRANCH.name} at a glance` })).toBeVisible();
    await expect(page.getByText('Sales minus refunds')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Branches compared' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Branches' })).toHaveCount(0);
    await page.goto('/admin/staff');
    await expect(page.getByText(`The team at ${E2E_BRANCH.name}`)).toBeVisible();
    await expect(page.getByRole('cell', { name: new RegExp(E2E_AGENT.email) })).toBeVisible();
    await expect(page.getByRole('cell', { name: new RegExp(E2E_ADMIN.email) })).toHaveCount(0);
    await expectNoSidewaysScroll(page);
    await page.goto('/admin/branches');
    await expect(page.getByRole('heading', { level: 1, name: 'Branches' })).toHaveCount(0);
  });

  test('an agent cannot open administration pages (FR-ACC-04)', async ({ page }) => {
    await logIn(page, E2E_AGENT);
    await expect(page).toHaveURL(/\/agent$/);
    await page.goto('/admin/staff');
    await expect(page.getByRole('heading', { name: 'Staff accounts' })).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });
});

test.describe('booking flow (FR-SRC-01, FR-SRC-03, FR-BKG-01)', () => {
  test('a visitor finds a trip, logs in to book it, enters a traveler and reaches the payment step', async ({ page }) => {
    await page.goto(`/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`);
    await page.getByRole('link', { name: new RegExp(E2E_TRIP.title) }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: E2E_TRIP.title })).toBeVisible();
    await expectNoSidewaysScroll(page);

    await page.getByRole('link', { name: 'Book now' }).first().click();
    await expect(page.getByText('Please log in to book this trip.')).toBeVisible();
    await page.getByLabel('Email').fill(E2E_CUSTOMER.email);
    await page.locator('input[type="password"]').fill(E2E_CUSTOMER.password);
    await page.getByRole('button', { name: 'Log in' }).click();

    await expect(page.getByRole('heading', { level: 1, name: `Book ${E2E_TRIP.title}` })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByLabel('Full name, as in the passport').fill('Smoke Traveler');
    await page.getByLabel('Date of birth').fill('1990-05-01');
    await page.getByLabel('Passport number').fill('SM1234567');
    await page.getByLabel('Passport expiry date').fill('2035-01-01');
    await page.getByRole('button', { name: 'Continue to payment' }).click();

    await expect(page).toHaveURL(/\/bookings\/[A-Z0-9]{6}$/);
    await expect(page.getByText('Places held for')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pay by card' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '**567' })).toBeVisible(); // the customer sees a masked passport
    await expectNoSidewaysScroll(page);
  });
});

test.describe('front desk (FR-BKG-07, FR-PAY-04, FR-BKG-05, FR-BKG-06)', () => {
  test('an agent books for a customer, records cash, and the customer sees it confirmed and can cancel it', async ({ page }, testInfo) => {
    test.slow();
    // Every browser project runs this test at the same time, on the same departure: a traveler name of its own
    // keeps the rooming list check to this run (one shared name matched 2 to 4 travelers).
    const walkIn = `Smoke Walk-in ${testInfo.project.name} ${testInfo.retry}`;
    await logIn(page, E2E_AGENT);
    await expect(page).toHaveURL(/\/agent$/);
    await page.goto('/agent/bookings/new');
    await page.getByLabel('Find the customer').fill(E2E_CUSTOMER.email);
    await page.getByRole('button', { name: new RegExp(E2E_CUSTOMER.name) }).click();
    await page.getByLabel('Destination').fill(E2E_TRIP.destination);
    await page.getByRole('button', { name: new RegExp(E2E_TRIP.title) }).first().click();
    await page.getByLabel('Full name, as in the passport').fill(walkIn);
    await page.getByLabel('Date of birth').fill('1985-02-03');
    await page.getByLabel('Passport number').fill('WK7654321');
    await page.getByLabel('Passport expiry date').fill('2035-01-01');
    await page.getByRole('button', { name: 'Hold the places' }).click();

    await expect(page).toHaveURL(/\/agent\/bookings\/[A-Z0-9]{6}$/);
    const reference = page.url().slice(-6);
    await expect(page.getByRole('cell', { name: 'WK7654321' })).toBeVisible(); // staff see the full passport
    await expectNoSidewaysScroll(page);
    await page.getByLabel('Receipt number').fill('R-SMOKE-1');
    await page.getByRole('button', { name: /^Record .* and confirm$/ }).click();
    await expect(page.getByRole('cell', { name: 'R-SMOKE-1' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Record payment' })).toHaveCount(0); // confirmed: nothing left to pay
    await expect(page.getByText(`Invoice_${reference}.pdf`)).toBeVisible(); // FR-PAY-05
    await expect(page.getByRole('button', { name: 'Attach' })).toBeVisible(); // FR-DOC-01

    // ENH-03 (KAN-108): the hotel's rooming list shows the confirmed traveler in a room.
    await page.getByRole('link', { name: 'Rooming list for this departure' }).click();
    await expect(page.getByText(walkIn)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Export CSV' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Waiting list' })).toBeVisible(); // ENH-01, staff side (UI-09)
    await expectNoSidewaysScroll(page);

    // The customer finds it in My bookings, opens it and cancels: the refund is shown before confirming.
    // End the agent's session on the server first: a rooming-list response still on its way can put the old
    // cookie back after clearCookies(), and /login then sends the "customer" to the agent's dashboard.
    expect((await page.request.post('/api/v1/auth/logout')).ok()).toBe(true);
    await page.context().clearCookies();
    await logIn(page, E2E_CUSTOMER);
    await expect(page).toHaveURL(/\/my-bookings$/); // customers land on My bookings
    await expect(page.getByRole('heading', { level: 1, name: 'My bookings' })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByRole('link', { name: new RegExp(`Booking ${reference}`) }).click();
    await page.getByRole('button', { name: 'Cancel booking' }).click();
    await expect(page.getByText(/^Refund: /)).toBeVisible();
    await page.getByLabel('Reason').fill('Smoke test cancellation');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
    await expect(page.getByText('This booking is cancelled')).toBeVisible();
  });
});

// UI-09 (KAN-134): the pages added in the week of 2026-11-30, on every engine and at 360 px: heading or main
// control visible, no JavaScript errors, no sideways scrolling, and 44 px touch targets on the phone projects.
test.describe("this week's new pages (UI-09)", () => {
  // Tests in one worker run one after the other, so one list per test is enough. WebKit also reports a request that
  // a navigation cut off ("Fetch API cannot load … due to access control checks") even when the app catches it:
  // these tests move between pages while the previous page's requests are still on their way, so that one is skipped.
  let pageErrors = [];
  test.beforeEach(({ page }) => {
    pageErrors = [];
    page.on('pageerror', (err) => {
      if (!/due to access control checks/.test(err.message)) pageErrors.push(err.message);
    });
  });
  test.afterEach(() => {
    expect(pageErrors, 'JavaScript errors on the page').toEqual([]);
  });

  test('booking form: the rooms step (ENH-03)', async ({ page }, testInfo) => {
    await logInCustomer(page, E2E_CUSTOMER);
    await openSmokeTrip(page);
    await page.getByRole('link', { name: 'Book now' }).first().click();
    await page.getByLabel('Number of travelers').selectOption('2');
    const rooms = page.getByRole('group', { name: 'Rooms' });
    await expect(rooms.getByLabel('Room 1', { exact: true })).toBeVisible();
    await rooms.getByRole('button', { name: 'Add a room' }).click();
    await expect(rooms.getByLabel('Traveler 2 sleeps in')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await snap(page, testInfo, 'rooms-step');
    await expectTouchTargets(rooms, testInfo);
  });

  test('waiting list: join a full date, see it on My bookings, leave it (ENH-01)', async ({ page }, testInfo) => {
    await logInCustomer(page, waitlistCustomer(testInfo.project.name));
    // A retry starts on no list.
    const { entries } = await (await page.request.get('/api/v1/waitlist')).json();
    for (const e of entries) await page.request.delete(`/api/v1/waitlist/${e.id}`);

    await openSmokeTrip(page);
    await page.getByRole('button', { name: 'Join the waiting list' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Join the waiting list' });
    await expect(dialog.getByLabel('Travelers')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await snap(page, testInfo, 'join-waiting-list');
    await expectTouchTargets(dialog, testInfo);
    await dialog.getByRole('button', { name: 'Join the list' }).click();
    await expect(page.getByText('You are on the waiting list')).toBeVisible();

    await page.goto('/my-bookings');
    const list = page.getByRole('region', { name: 'Waiting lists' });
    await expect(list.getByText(/You are number \d+ on the list\./)).toBeVisible();
    await expectNoSidewaysScroll(page);
    await snap(page, testInfo, 'my-waiting-lists');
    await expectTouchTargets(list, testInfo);
    await list.getByRole('button', { name: 'Leave the list' }).click();
    await expect(list).toHaveCount(0);
  });

  test('pay-by-link: the customer sees the booking and the card button (ENH-06)', async ({ page }, testInfo) => {
    await page.goto(`/pay/${E2E_FULL.payToken}`);
    await expect(page.getByRole('heading', { level: 1, name: E2E_TRIP.title })).toBeVisible();
    await expect(page.getByText(`Booking ${E2E_FULL.reference}`)).toBeVisible();
    const pay = page.getByRole('region', { name: 'Pay to confirm' });
    await expect(pay.getByRole('button', { name: 'Pay by card' })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await snap(page, testInfo, 'pay-by-link');
    await expectTouchTargets(pay, testInfo);

    await page.goto('/pay/no-such-link-token-000000');
    await expect(page.getByText("This link can't be used")).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('profile: download my data and close my account (ENH-19)', async ({ page }, testInfo) => {
    await logInCustomer(page, E2E_CUSTOMER);
    await page.goto('/profile');
    await expect(page.getByRole('heading', { level: 1, name: 'My profile' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download JSON' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible();
    await page.getByRole('button', { name: 'Close my account' }).click();
    await expect(page.getByLabel('Confirm your password')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await snap(page, testInfo, 'profile');
    await expectTouchTargets(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Download my data' }) }), testInfo);
    await expectTouchTargets(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Close my account' }) }), testInfo);
    await page.getByRole('button', { name: 'Keep account' }).click(); // nothing is closed
    await expect(page.getByRole('button', { name: 'Close my account' })).toBeVisible();
  });

  test('customer record: staff notes and tags (ENH-14)', async ({ page }, testInfo) => {
    await logIn(page, E2E_AGENT);
    await expect(page).toHaveURL(/\/agent$/);
    await page.goto('/agent/customers');
    await page.getByLabel('Search').fill(E2E_CUSTOMER.email);
    await page.getByRole('link', { name: E2E_CUSTOMER.name, exact: true }).click();
    const notes = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Staff notes and tags' }) });
    await expect(notes.getByLabel('Add note')).toBeEnabled(); // loaded
    await expectNoSidewaysScroll(page);
    await snap(page, testInfo, 'staff-notes');
    await expectTouchTargets(notes, testInfo);
  });

  test('package editor: the departure series form (ENH-16)', async ({ page }, testInfo) => {
    await logIn(page, E2E_ADMIN);
    await expect(page).toHaveURL(/\/admin$/);
    await openSmokeTrip(page);
    const packageId = page.url().match(/\/packages\/(\d+)/)[1];
    await page.goto(`/admin/catalog/packages/${packageId}`);
    await page.getByRole('button', { name: 'Add series' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add departure series' });
    // A preview only: nothing is saved.
    const inAYear = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
    await dialog.getByLabel('First departure').fill(inAYear);
    await dialog.getByRole('button', { name: 'Preview dates' }).click();
    await expect(dialog.getByRole('list', { name: 'Departure preview' })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await snap(page, testInfo, 'series-form');
    await expectTouchTargets(dialog, testInfo);
  });
});
