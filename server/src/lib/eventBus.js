// Internal event bus between modules (SRS Section 5.4, Table 9).
// Side effects such as emails and audit entries listen here instead of being called directly.
const { EventEmitter } = require('events');

const bus = new EventEmitter();
bus.setMaxListeners(50);

// Event names used across modules. Add new ones here so they stay in one place.
const Events = Object.freeze({
  CUSTOMER_DELETED: 'customer.deleted',
  CUSTOMER_REGISTERED: 'customer.registered',
  CUSTOMER_CONFIRMED: 'customer.confirmed',
  LOGIN_SUCCEEDED: 'auth.login.succeeded',
  LOGIN_FAILED: 'auth.login.failed',
  ACCOUNT_LOCKED: 'auth.account.locked',
  LOGGED_OUT: 'auth.logout',
  PASSWORD_RESET_REQUESTED: 'auth.password.reset_requested',
  PASSWORD_CHANGED: 'auth.password.changed',
  STAFF_CREATED: 'staff.created',
  STAFF_UPDATED: 'staff.updated',
  STAFF_DEACTIVATED: 'staff.deactivated',
  STAFF_INVITED: 'staff.invited',
  STAFF_PASSWORD_SET: 'staff.password_set',
  BRANCH_CREATED: 'branch.created',
  BRANCH_UPDATED: 'branch.updated',
  BRANCH_DEACTIVATED: 'branch.deactivated',
  BRANCH_REACTIVATED: 'branch.reactivated',
  MAINTENANCE_SCHEDULED: 'maintenance.scheduled',
  POLICY_CHANGED: 'policy.changed',
  INVOICE_LAYOUT_CHANGED: 'invoice_layout.changed',
  EXPENSE_ADDED: 'expense.added',
  EXPENSE_CHANGED: 'expense.changed',
  EXPENSE_DELETED: 'expense.deleted',
  CATALOG_CHANGED: 'catalog.changed',
  BOOKING_CREATED: 'booking.created',
  BOOKING_STATUS_CHANGED: 'booking.status_changed',
  BOOKING_CONFIRMED: 'booking.confirmed',
  BOOKING_CANCELLED: 'booking.cancelled',
  BOOKING_EXPIRED: 'booking.expired',
  BOOKING_COMPLETED: 'booking.completed',
  BOOKING_TRAVELERS_CHANGED: 'booking.travelers_changed',
  CUSTOMER_CREATED: 'customer.created',
  CUSTOMER_CHANGED: 'customer.changed',
  REFUND_STARTED: 'refund.started',
  PAYMENT_RECEIVED: 'payment.received',
  PAYMENT_LATE: 'payment.late',
  REFUND_COMPLETED: 'refund.completed',
  REFUND_FAILED: 'refund.failed',
  REFUND_RETRIED: 'refund.retried',
  ALERT_HANDLED: 'alert.handled',
  DOCUMENT_ATTACHED: 'document.attached',
  REVIEW_ADDED: 'review.added',
  REVIEW_HIDDEN: 'review.hidden',
  REVIEW_SHOWN: 'review.shown',
  BOOKING_HOLD_EXTENDED: 'booking.hold_extended', // ENH-06 (KAN-111)
  PAYMENT_LINK_REQUESTED: 'payment.link_requested', // M8 creates the token and emails it; never carries the token
  PAYMENT_LINK_SENT: 'payment.link_sent', // never carries the token
  PAYMENT_LINK_OPENED: 'payment.link_opened',
  CASH_REQUESTED: 'payment.cash_requested', // the customer will pay cash at a branch
  CASH_CODE_ISSUED: 'payment.cash_code_issued', // a staff member took the cash; never carries the code
  CASH_REQUEST_CANCELLED: 'payment.cash_cancelled',
  WAITLIST_JOINED: 'waitlist.joined', // ENH-01 (KAN-106)
  WAITLIST_OFFERED: 'waitlist.offered', // places held for 12 hours; the customer is emailed
  WAITLIST_EXPIRED: 'waitlist.expired',
  WAITLIST_LEFT: 'waitlist.left',
  SETTINGS_CHANGED: 'settings.changed', // ENH-09: an administrator changed an agency setting
  REVIEW_REPLIED: 'review.replied', // ENH-10: the first reply; the customer is emailed once
  REVIEW_REPLY_EDITED: 'review.reply_edited', // audit only, no second email
  DEPARTURE_CANCELLED: 'departure.cancelled',
});

// Listeners still running, so tests can wait for them (idle()) instead of sleeping.
const pending = new Set();

// Listener errors must never break the request that emitted the event.
function on(event, handler) {
  bus.on(event, (payload) => {
    const run = (async () => {
      try {
        await handler(payload);
      } catch (err) {
        console.error(`Listener for ${event} failed:`, err);
      }
    })();
    pending.add(run);
    run.finally(() => pending.delete(run));
  });
}

function emit(event, payload) {
  bus.emit(event, payload);
}

// Resolves once every listener started so far has finished, including listeners started by those listeners.
async function idle() {
  while (pending.size) await Promise.allSettled([...pending]);
}

module.exports = { Events, on, emit, idle };
