// Smoke suite (NFR-COM-01, KAN-77) and the 360 px rule (KAN-84):
// every page opens on every engine, and on a 360 px phone nothing scrolls sideways.
// When a module ships a page (search, package details, booking, My bookings), add it to PUBLIC_PAGES
// or STAFF_PAGES; the booking flow up to the payment redirect is added with M4/M5.
import { createHash, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { E2E_ADMIN, E2E_AGENT, E2E_BRANCH, E2E_BRANCH_ADMIN, E2E_CUSTOMER, E2E_FULL, E2E_TRIP, arabicCustomer, waitlistCustomer } from './accounts.js';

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

// KAN-116: the whole site in Arabic: right to left, an Arabic heading, nothing wider than the window.
const ARABIC = /[؀-ۿ]/;
async function expectArabicPage(page) {
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(ARABIC);
  await expectNoSidewaysScroll(page);
}
const useArabic = (page) =>
  page.addInitScript(() => {
    localStorage.setItem('bb-language', 'ar');
    document.cookie = 'bb-language=ar; Path=/; Max-Age=31536000; SameSite=Lax';
  });

test.describe('in Arabic (KAN-116)', () => {
  test('a customer whose language is Arabic books: the trip, the form, their pages', async ({ page }, testInfo) => {
    const account = arabicCustomer(testInfo.project.name);
    await useArabic(page);
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(account.email);
    await page.locator('input[type="password"]').fill(account.password);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page).toHaveURL(/\/my-bookings$/);
    await expectArabicPage(page);
    for (const path of ['/profile', '/saved-trips']) {
      await page.goto(path);
      await expectArabicPage(page);
    }
    const { results } = await (await page.request.get(`/api/v1/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`)).json();
    await page.goto(`/packages/${results[0].packageId}`);
    await expect(page.getByRole('heading', { level: 2 }).filter({ hasText: ARABIC }).first()).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.goto(`/book/${results[0].departureId}`);
    await expectArabicPage(page);
    await expect(page.getByRole('heading', { name: 'الملخّص' })).toBeVisible();
    // A message of the shared schemas, in Arabic, under its field.
    await page.getByRole('button', { name: 'المتابعة إلى الدفع' }).click();
    await expect(page.getByText('الاسم الكامل مطلوب.').first()).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('every staff page', async ({ page }) => {
    test.slow();
    await logIn(page, E2E_ADMIN);
    await expect(page).toHaveURL(/\/admin$/);
    await useArabic(page);
    for (const { path } of STAFF_PAGES) {
      await page.goto(path);
      await expectArabicPage(page);
    }
  });
});

test.describe('saved trips (ENH-08, KAN-113)', () => {
  test('a customer saves a trip with the heart and finds it on Saved trips', async ({ page }, testInfo) => {
    // One customer per browser project: they run at the same time, and one's click could unsave another's trip.
    await logIn(page, waitlistCustomer(testInfo.project.name));
    await expect(page).toHaveURL(/\/my-bookings$/);
    await page.goto(`/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`);
    const heart = page.getByRole('button', { name: new RegExp(`^(Save|Remove) ${E2E_TRIP.title}`) }).first();
    await expect(heart).toBeVisible();
    // A trip saved by an earlier run is still saved: end up saved whatever the start was.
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
  test('the boarding pass suggests destinations after two letters and searches the one picked', async ({ page }) => {
    await page.goto('/');
    const to = page.getByRole('combobox', { name: 'To' });
    await to.fill(E2E_TRIP.destination.slice(0, 1));
    await expect(page.getByRole('listbox')).toBeHidden(); // one letter: nothing yet
    await to.fill(E2E_TRIP.destination.slice(0, 2));
    const option = page.getByRole('option', { name: new RegExp(`^${E2E_TRIP.destination}`) });
    await expect(option).toBeVisible();
    await expect(option).toContainText(E2E_TRIP.country);

    // Keyboard: arrow down then Enter picks the suggestion without submitting the form.
    await to.press('ArrowDown');
    await expect(to).toHaveAttribute('aria-activedescendant', /.+/);
    await to.press('Enter');
    await expect(to).toHaveValue(E2E_TRIP.destination);
    await expect(page.getByRole('listbox')).toBeHidden();
    await expect(page).toHaveURL(/\/$/);

    await page.getByRole('button', { name: 'Find my trip' }).click();
    await expect(page).toHaveURL(new RegExp(`/search\\?destination=${encodeURIComponent(E2E_TRIP.destination).replace(/%20/g, '\\+')}`));
    await expect(page.getByRole('link', { name: new RegExp(E2E_TRIP.title) }).first()).toBeVisible();
  });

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
    await expect(pay.getByLabel('Card number')).toBeVisible(); // the card form (CARD_PAYMENTS=demo, the default)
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
