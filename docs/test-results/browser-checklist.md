# Browser and device checklist (NFR-COM-01, KAN-77 and KAN-84)

## Automated (every pull request)

`npm run e2e` (CI job "Browsers - Playwright smoke suite") opens every built page on:

| Project | Engine | Window |
| --- | --- | --- |
| chromium | Chrome / Edge engine | 1280x720 |
| firefox | Firefox | 1280x720 |
| webkit | Safari engine | 1280x720 |
| mobile-360 | Chrome engine, touch | 360x740 |
| mobile-360-webkit | Safari engine, touch | 360x740 |

On each page it checks: the page opens without JavaScript errors, the main heading shows, and
`document.documentElement.scrollWidth <= innerWidth` (no sideways scrolling). It also logs in as an administrator
and an agent and checks the staff pages and role limits.

**Add every new page** to `PUBLIC_PAGES` or `STAFF_PAGES` in `client/e2e/smoke.spec.js` in the same PR.
When M4/M5 ship, add the booking flow up to the payment redirect, and My bookings.

## Manual (before the phase-3 tests): TC-COM-01-01 and TC-COM-01-02

One full booking per browser version, from search to the confirmation page. Write the version from
Help > About.

| Browser | Version | Device | Full booking works | No sideways scroll | Tables scroll in their own box | Tester | Date |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Chrome (latest) | | Windows laptop | | | | | |
| Chrome (latest - 1) | | Windows laptop | | | | | |
| Firefox (latest) | | Windows laptop | | | | | |
| Firefox (latest - 1) | | Windows laptop | | | | | |
| Edge (latest) | | Windows laptop | | | | | |
| Edge (latest - 1) | | Windows laptop | | | | | |
| Safari (latest) | | Mac | | | | | |
| Safari (latest - 1) | | Mac or older iPhone | | | | | |
| Chrome | | real Android phone, 360 px wide | | | | | |
| Safari | | iPhone | | | | | |

Tip for "latest - 1": Chrome and Edge older versions run from portable builds; Firefox keeps an
ESR release; Safari's previous version is usually on any Mac or iPhone that hasn't updated yet.

## 360 px pass, current pages (KAN-84)

Checked automatically on 2026-11-26 (Chromium and WebKit at 360x740): `/`, `/login`, `/register`,
`/forgot-password`, `/reset-password`, `/search`, `/credits`, 404, `/admin`, `/admin/staff`,
`/admin/maintenance`, `/agent/customers`. All pass.

Fixed during the pass: the home page's departure board scrolled sideways by up to 11 px on 1280 px screens,
because the rotating stamp on the postcard reached past the window edge (now clipped with `overflow-x: clip`).
