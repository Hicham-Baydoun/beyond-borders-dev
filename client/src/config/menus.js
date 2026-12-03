// Every menu in the app, keyed by role (SRS Table 8, KAN-82). Add a page here and it appears in the right menus.
// This only shapes the UI: the server checks the role on every request (FR-ACC-04).
//
// Public header (Layout.jsx): VISITOR and CUSTOMER.
// Staff side menu (StaffLayout.jsx): AGENT gets the front desk; ADMINISTRATOR (one branch) and SUPER_ADMIN
// (head office, every branch) also get administration. An item with `roles` shows only to those roles.
// A branch administrator runs one branch (its staff, expenses, alerts and reports). What every branch shares
// (branches, catalog, promo codes, reviews, maintenance, settings, the audit log and the email outbox) is head
// office's: those items are SUPER_ADMIN only, and the server answers 403 to anyone else.

import { STAFF_ROLES } from '@bb/shared';

export { STAFF_ROLES };

export const publicMenus = {
  VISITOR: [{ to: '/search', label: 'Explore trips' }],
  CUSTOMER: [
    { to: '/search', label: 'Explore trips' },
    { to: '/my-bookings', label: 'My bookings' },
    // ENH-08 (KAN-113): `count` names a number Layout.jsx shows next to the label.
    { to: '/saved-trips', label: 'Saved trips', count: 'savedTrips' },
    { to: '/profile', label: 'Profile' },
  ],
};

// icon: a key of `paths` in components/StaffLayout.jsx
// built: true once the real page exists (App.jsx maps it); otherwise the route shows ComingSoon with the ticket.
const frontDesk = {
  title: 'Front desk',
  items: [
    { to: '/agent/customers', label: 'Customers', icon: 'people', ticket: 'M7 Customers (KAN-12)', built: true },
    { to: '/agent/bookings', label: 'Bookings', icon: 'ticket', ticket: 'M4 Booking (KAN-9)', built: true },
    { to: '/agent/bookings/new', label: 'New booking', icon: 'plus', ticket: 'FR-BKG-07 (KAN-41)', built: true },
    { to: '/agent/payments/received', label: 'Payments', icon: 'cash', ticket: 'Payments received', built: true },
    { to: '/agent/payments', label: 'Refunds', icon: 'card', ticket: 'M5 Payment (KAN-10)', built: true },
  ],
};

const administration = {
  title: 'Administration',
  items: [
    { to: '/admin/branches', label: 'Branches', icon: 'branch', ticket: 'Branches', built: true, roles: ['SUPER_ADMIN'] },
    { to: '/admin/catalog', label: 'Catalog', icon: 'globe', ticket: 'M2 Catalog (KAN-7)', built: true, roles: ['SUPER_ADMIN'] },
    { to: '/admin/staff', label: 'Staff', icon: 'badge', ticket: 'FR-ACC-06 (KAN-25)', built: true },
    { to: '/admin/maintenance', label: 'Maintenance', icon: 'moon', ticket: 'NFR-AVA-01 (KAN-72)', built: true, roles: ['SUPER_ADMIN'] },
    { to: '/admin/expenses', label: 'Expenses', icon: 'tag', ticket: 'BRN-05 (KAN-98)', built: true },
    { to: '/admin/cancellation-policy', label: 'Cancellation rules', icon: 'scale', ticket: 'FR-ADM-04 (KAN-67)', built: true },
    { to: '/admin/alerts', label: 'Alerts', icon: 'card', ticket: 'ALERT-01 (KAN-101)', built: true },
    { to: '/admin/reviews', label: 'Reviews', icon: 'star', ticket: 'FR-REV-02 (KAN-61)', built: true, roles: ['SUPER_ADMIN'] },
    { to: '/admin/promo-codes', label: 'Promo codes', icon: 'tag', ticket: 'ENH-05 (KAN-110)', built: true, roles: ['SUPER_ADMIN'] },
    { to: '/admin/reports', label: 'Reports', icon: 'chart', ticket: 'M10 Reports (KAN-15)', built: true },
    { to: '/admin/audit', label: 'Audit log', icon: 'list', ticket: 'FR-ADM-02 (KAN-66)', built: true, roles: ['SUPER_ADMIN'] },
    { to: '/admin/emails', label: 'Email outbox', icon: 'mail', ticket: 'FR-NOT-01 (KAN-56)', built: true, roles: ['SUPER_ADMIN'] },
    { to: '/admin/invoice-forms', label: 'Invoice forms', icon: 'doc', ticket: 'Invoice forms', built: true, roles: ['SUPER_ADMIN'] },
    { to: '/admin/settings', label: 'Settings', icon: 'cog', ticket: 'M11 Admin (KAN-16)', built: true, roles: ['SUPER_ADMIN'] },
  ],
};

const forRole = (role, groups) =>
  groups.map((g) => ({ ...g, items: g.items.filter((i) => !i.roles || i.roles.includes(role)) }));

export const staffMenus = {
  AGENT: [frontDesk],
  ADMINISTRATOR: forRole('ADMINISTRATOR', [frontDesk, administration]),
  SUPER_ADMIN: forRole('SUPER_ADMIN', [frontDesk, administration]),
};

export const ADMIN_ROLES = ['ADMINISTRATOR', 'SUPER_ADMIN'];

// Where each role lands after login and when clicking its name.
export const roleHome = { CUSTOMER: '/my-bookings', AGENT: '/agent', ADMINISTRATOR: '/admin', SUPER_ADMIN: '/admin' };

export const roleLabel = {
  CUSTOMER: 'Customer',
  AGENT: 'Travel agent',
  ADMINISTRATOR: 'Branch administrator',
  SUPER_ADMIN: 'Super admin',
};

// Every staff page, flattened, for routes and the dashboard tiles.
export const staffPages = [...frontDesk.items, ...administration.items];
