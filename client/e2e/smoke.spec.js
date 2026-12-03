// Smoke suite (NFR-COM-01, KAN-77) and the 360 px rule (KAN-84):
// every page opens on every engine, and on a 360 px phone nothing scrolls sideways.
// When a module ships a page (search, package details, booking, My bookings), add it to PUBLIC_PAGES
// or STAFF_PAGES; the booking flow up to the payment redirect is added with M4/M5.
import { createHash, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { E2E_ADMIN, E2E_AGENT, E2E_BRANCH, E2E_BRANCH_ADMIN, E2E_CUSTOMER, E2E_TRIP } from './accounts.js';

const PUBLIC_PAGES = [
  { path: '/', heading: null }, // the home page heading animates; checked separately below
  { path: '/login', heading: 'Welcome back' },
  { path: '/register', heading: /Create/i },
  { path: '/forgot-password', heading: 'Forgot your password?' },
  { path: '/reset-password', heading: 'Choose a new password' },
  { path: '/search', heading: 'Explore trips' },
  { path: '/credits', heading: /credits/i },
  // ENH-08 (KAN-113): the alert email's stop link; an incomplete one says so without logging in.
  { path: '/saved-trips/alerts-off?id=1&t=short', heading: 'Saved trip alerts' },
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
  { path: '/admin/invoice-forms', heading: 'Invoice forms' },
  { path: '/admin/invoice-forms/new', heading: 'New invoice form' },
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

  test('Arabic homepage and search use RTL without overflowing a 360px screen', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('bb-language', 'ar');
      document.cookie = 'bb-language=ar; Path=/; Max-Age=31536000; SameSite=Lax';
    });
    await page.setViewportSize({ width: 360, height: 740 });

    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('حيث تسافر الأحلام أبعد');
    await expectNoSidewaysScroll(page);

    await page.setViewportSize({ width: 1280, height: 900 });
    await expectNoSidewaysScroll(page);
    await page.goto('/search');
    await expect(page.getByRole('heading', { level: 1, name: 'استكشف الرحلات' })).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('sign-up asks for the branch nearest to the customer', async ({ page }) => {
    await page.goto('/register');
    await expect(page.getByLabel('Your branch')).toContainText(E2E_BRANCH.name);
  });

  test('forgot password answers the same for any email (FR-ACC-05)', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByLabel('Email').fill(`nobody-${Date.now()}@bbtravel.test`);
    await page.getByRole('button', { name: 'Send me a link' }).click();
    await expect(page.getByText('Check your inbox')).toBeVisible();
  });
});

test('Arabic language selection sets RTL and persists for the visitor', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  // The language choice is in the settings menu (⋮), so the header still fits a 360 px phone.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('#language-select').selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'حيث تسافر الأحلام أبعد.' })).toBeVisible();
  await expect(page.locator('#language-select')).toHaveValue('ar');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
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

  test('a super admin designs an invoice form from the database fields and sees which branch prints it', async ({ page }) => {
    await logIn(page, E2E_ADMIN);
    await expect(page).toHaveURL(/\/admin$/);
    await page.goto('/admin/invoice-forms');
    await expect(page.getByRole('heading', { level: 1, name: 'Invoice forms' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: `Invoice form for ${E2E_BRANCH.name}` })).toBeVisible();
    await page.getByRole('link', { name: 'New form' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'New invoice form' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Text: Invoice number' })).toBeVisible(); // starts from the standard layout
    await page.locator('summary').filter({ hasText: /^Customer$/ }).click(); // open the Customer entity in the field list
    await page.getByRole('button', { name: /^Full name/ }).first().click();
    await expect(page.getByRole('button', { name: 'Field: Customer › Full name' }).last()).toBeVisible();
    await page.getByRole('button', { name: 'Preview PDF' }).click();
    await expect(page.getByRole('dialog', { name: 'Invoice preview' })).toBeVisible();
    await expect(page.locator('iframe[title="Invoice preview"]')).toHaveAttribute('src', /\/api\/v1\/admin\/invoice-forms\/preview/);
    await expectNoSidewaysScroll(page);
  });

  test('a branch administrator sees only their branch and none of the head-office pages', async ({ page }) => {
    await logIn(page, E2E_BRANCH_ADMIN);
    await expect(page).toHaveURL(/\/admin$/);
    // Their branch only: its own money and profit (BRN-04), but no table comparing branches.
    await expect(page.getByRole('heading', { name: `${E2E_BRANCH.name} at a glance` })).toBeVisible();
    await expect(page.getByText('Sales minus refunds')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Branches compared' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Branches' })).toHaveCount(0);
    // What every branch shares is head office's: no menu item, and the address shows the 403 page.
    for (const name of ['Catalog', 'Maintenance', 'Promo codes', 'Reviews', 'Audit log', 'Email outbox', 'Settings', 'Invoice forms']) {
      await expect(page.getByRole('link', { name })).toHaveCount(0);
    }
    await page.goto('/admin/maintenance');
    await expect(page.getByRole('heading', { level: 1, name: /isn.t on your itinerary/ })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Planned maintenance' })).toHaveCount(0);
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

test.describe('saved trips (ENH-08, KAN-113)', () => {
  test('a customer saves a trip with the heart and finds it on Saved trips', async ({ page }) => {
    await logIn(page, E2E_CUSTOMER);
    await expect(page).toHaveURL(/\/my-bookings$/);
    await page.goto(`/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`);
    const heart = page.getByRole('button', { name: new RegExp(`^(Save|Remove) ${E2E_TRIP.title}`) }).first();
    await expect(heart).toBeVisible();
    // Every browser project uses the same customer at the same time: end up saved whatever the start was.
    await expect(async () => {
      if ((await heart.getAttribute('aria-pressed')) !== 'true') await heart.click();
      await expect(heart).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
    }).toPass({ timeout: 15000 });
    await expectNoSidewaysScroll(page);

    await page.goto('/saved-trips');
    await expect(page.getByRole('heading', { level: 1, name: 'Saved trips' })).toBeVisible();
    await expect(page.getByRole('link', { name: E2E_TRIP.title }).first()).toBeVisible();
    await expect(page.getByLabel('Email me about new dates and price drops').first()).toBeVisible();
    await expectNoSidewaysScroll(page);
  });
});

test.describe('booking flow (FR-SRC-01, FR-SRC-03, FR-BKG-01)', () => {
  test('a visitor finds a trip, logs in to book it, enters a traveler and reaches the payment step', async ({
    page,
  }) => {
    await page.goto(`/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`);
    await page
      .getByRole('link', { name: new RegExp(E2E_TRIP.title) })
      .first()
      .click();
    await expect(page.getByRole('heading', { level: 1, name: E2E_TRIP.title })).toBeVisible();
    await expectNoSidewaysScroll(page);

    await page.getByRole('link', { name: 'Book now' }).first().click();
    await expect(page.getByText('Please log in to book this trip.')).toBeVisible();
    await page.getByLabel('Email').fill(E2E_CUSTOMER.email);
    await page.locator('input[type="password"]').fill(E2E_CUSTOMER.password);
    await page.getByRole('button', { name: 'Log in' }).click();

    await expect(page.getByRole('heading', { level: 1, name: `Book ${E2E_TRIP.title}` })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByLabel('Full name, as in the passport').fill('Test Traveler One');
    await page.getByLabel('Date of birth').fill('1990-05-01');
    await page.getByLabel('Passport number').fill('TEST00001');
    await page.getByLabel('Passport expiry date').fill('2035-01-01');

    // UI-06 (KAN-131): a code the server does not know shows its message under the field, the total stops saying it
    // is updating, and removing the code gives the normal form back.
    const summary = page.getByLabel('Price summary');
    await summary.getByLabel('Have a code?').fill('nosuchcode');
    await summary.getByRole('button', { name: 'Apply' }).click();
    await expect(summary.getByText("We don't know this code.", { exact: false })).toBeVisible();
    await expect(summary.getByText('Updating the price…')).toHaveCount(0);
    await summary.getByRole('button', { name: 'Remove' }).click();
    await expect(summary.getByText("We don't know this code.", { exact: false })).toHaveCount(0);

    await page.getByRole('button', { name: 'Continue to payment' }).click();

    await expect(page).toHaveURL(/\/bookings\/[A-Z0-9]{6}$/);
    await expect(page.getByText('Places held for')).toBeVisible();
    await expect(page.getByLabel('Card number')).toBeVisible(); // the card form (CARD_PAYMENTS=demo, the default)
    await expect(page.getByRole('button', { name: /^Pay \$480/ })).toBeVisible();
    await expect(page.getByRole('cell', { name: '**001' })).toBeVisible(); // the customer sees a masked passport (TEST00001)
    await expectNoSidewaysScroll(page);
  });

  test('the total never shows a price for older choices while a new one is on its way (UI-06)', async ({ page }) => {
    // The price API is answered here. The quote for the first date of birth is held back until the test lets it go,
    // after the quote for the second date is already on screen; the second one is answered at once.
    const gate = () => {
      let open;
      const shut = new Promise((resolve) => {
        open = resolve;
      });
      return { shut, open };
    };
    const slowAsked = gate();
    const slowRelease = gate();
    const slowAnswered = gate();
    await page.route('**/api/v1/bookings/quote', async (route) => {
      const slow = route.request().postDataJSON().travelers[0].dateOfBirth === '1990-05-01';
      const total = slow ? '400.00' : '350.00';
      if (slow) {
        slowAsked.open();
        await slowRelease.shut;
      }
      const line = { category: 'ADULT', label: 'Adult', unitPrice: total, count: 1, amount: total };
      await route.fulfill({
        json: { quote: { priceLines: [line], totalPrice: total, promo: { code: 'SMOKE', discount: '80.00' }, promoNotice: null } },
      });
      if (slow) slowAnswered.open();
    });

    await logIn(page, E2E_CUSTOMER);
    await expect(page).toHaveURL(/\/my-bookings$/);
    await page.goto(`/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`);
    await page.getByRole('link', { name: new RegExp(E2E_TRIP.title) }).first().click();
    await page.getByRole('link', { name: 'Book now' }).first().click();
    const summary = page.getByLabel('Price summary');
    await page.getByLabel('Date of birth').fill('1990-05-01');
    await summary.getByLabel('Have a code?').fill('smoke');
    await summary.getByRole('button', { name: 'Apply' }).click();
    await slowAsked.shut;

    // The date of birth changes while the first quote is still on its way.
    await page.getByLabel('Date of birth').fill('1991-05-01');
    await expect(summary.getByText('Updating the price…')).toBeVisible();
    await expect(summary.getByRole('button', { name: 'Continue to payment' })).toBeDisabled();
    await expect(summary.getByText('$350').first()).toBeVisible();
    // Only now does the late answer for the old date arrive; it must not replace the newer total.
    const lateRead = page.waitForEvent('requestfinished', (r) => r.url().includes('/bookings/quote') && r.postDataJSON().travelers[0].dateOfBirth === '1990-05-01');
    slowRelease.open();
    await slowAnswered.shut;
    await lateRead;
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))); // let React render
    await expect(summary.getByText('$350').first()).toBeVisible();
    await expect(summary.getByText('$400')).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });
});

test.describe('saved travelers (ENH-07, KAN-112)', () => {
  test('a customer opens Saved travelers on the profile page and it fits the screen', async ({ page }) => {
    await logIn(page, E2E_CUSTOMER);
    await expect(page).toHaveURL(/\/my-bookings$/);
    await page.goto('/profile#saved-travelers');
    await expect(page.getByRole('heading', { level: 2, name: 'Saved travelers' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add a traveler' })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.getByRole('button', { name: 'Add a traveler' }).click();
    await expect(page.getByRole('dialog').getByLabel('Passport number')).toBeVisible();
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
    await page
      .getByRole('button', { name: new RegExp(E2E_TRIP.title) })
      .first()
      .click();
    await page.getByLabel('Full name, as in the passport').fill(walkIn);
    await page.getByLabel('Date of birth').fill('1985-02-03');
    await page.getByLabel('Passport number').fill('TEST00002');
    await page.getByLabel('Passport expiry date').fill('2035-01-01');
    await page.getByRole('button', { name: 'Hold the places' }).click();

    await expect(page).toHaveURL(/\/agent\/bookings\/[A-Z0-9]{6}$/);
    const reference = page.url().slice(-6);
    await expect(page.getByRole('cell', { name: 'TEST00002' })).toBeVisible(); // staff see the full passport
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

