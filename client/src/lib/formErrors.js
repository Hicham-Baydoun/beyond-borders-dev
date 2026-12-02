// Turns an API error into form errors (KAN-83). Kept free of React so it can be tested with node:test.
//
// The server answers validation failures with 400 { error, details: { field: [messages] } }.
// Field messages go under their field; everything else becomes one message for the whole form.

/**
 * @param {{ status?: number, message?: string, details?: Record<string, string[] | string> }} err
 * @param {string[]} knownFields names of the fields on this form. Nested names count too:
 *   "travelers.1.passportExpiry" belongs to a form that has "travelers".
 * @returns {{ fields: Record<string, string>, form: string | null, retry: boolean }}
 */
// Each server or schema message has its own key, whose English text is the message itself (formErrors.test.js checks
// it), so English pages read exactly as the server wrote them.
export const ERROR_KEYS = new Map([
  ['Enter your email address.', 'formErrors.emailRequired'],
  ['Enter a valid email address, for example name@example.com.', 'formErrors.invalidEmail'],
  ['Enter your password.', 'formErrors.passwordRequired'],
  ['Choose a password.', 'formErrors.passwordChoose'],
  ['Use a password of at most 128 characters.', 'formErrors.passwordMax'],
  ['Use at least 8 characters, with at least one letter and one digit.', 'formErrors.passwordRule'],
  ['Enter your full name.', 'formErrors.fullNameRequired'],
  ['Enter your phone number.', 'formErrors.phoneRequired'],
  ['Enter a valid phone number, for example +961 70 123 456.', 'formErrors.phoneInvalid'],
  ['Enter a phone number with at least 7 digits, for example +961 70 123 456.', 'formErrors.phoneShort'],
  ['Wrong email or password. Check both and try again.', 'formErrors.wrongLogin'],
  ['Please confirm your email address first. We can send you a new link.', 'formErrors.unconfirmed'],
  ['This account has been deactivated. Contact your administrator.', 'formErrors.deactivated'],
  ['An account with this email already exists. Log in with it instead.', 'formErrors.duplicateEmail'],
  ['This password is not right. Enter your current password and try again.', 'formErrors.passwordNotRight'],
  ['Cancel your upcoming trip or contact the agency before closing your account.', 'formErrors.upcomingTrip'],
  ['Too many attempts from your network. Wait 15 minutes, then try again.', 'formErrors.tooManyAttempts'],
  ['Too many requests from your network. Wait a minute, then try again.', 'formErrors.tooManyRequests'],
  ['We could not reach Beyond Borders. Check your internet connection and try again.', 'formErrors.offline'],
  ['This link has expired. Request a new confirmation email.', 'formErrors.confirmationExpired'],
  ['This confirmation link is not valid. Check that you copied the whole link, or request a new one.', 'formErrors.confirmationInvalid'],
  ['Some fields are not valid. Please correct them and try again.', 'formErrors.fieldsInvalid'],
  ['Something went wrong on our side. Please try again in a moment.', 'formErrors.serverError'],
  ['Choose the branch nearest to you.', 'formErrors.branchRequired'],
  ['This branch is closed or no longer exists. Choose an open branch.', 'formErrors.branchClosed'],
  ['Your branch is saved.', 'formErrors.branchSaved'],
  ['This link has already been used. You can log in now.', 'formErrors.confirmationUsed'],
  ['Your email is confirmed. You can log in now.', 'formErrors.confirmationDone'],
  ['If this email has an account waiting for confirmation, we sent a new link. Check your inbox.', 'formErrors.confirmationResent'],
]);

// A server message in the page language when it is a known one, else as the server wrote it (always in English).
export function localizeError(message, translate = null) {
  const key = ERROR_KEYS.get(message);
  return key && translate ? translate(key) : message;
}

export function mapServerErrors(err, knownFields = [], translate = null) {
  const localize = (message) => localizeError(message, translate);
  const fields = {};
  const leftovers = [];
  if (err?.status === 400 && err.details && typeof err.details === 'object') {
    for (const [name, messages] of Object.entries(err.details)) {
      const first = Array.isArray(messages) ? messages[0] : messages;
      if (typeof first !== 'string') continue;
      if (knownFields.includes(name) || knownFields.some((k) => name.startsWith(`${k}.`))) fields[name] = localize(first);
      else leftovers.push(localize(first));
    }
  }
  const hasFieldErrors = Object.keys(fields).length > 0;
  let form = null;
  if (leftovers.length) form = leftovers.join(' ');
  else if (!hasFieldErrors) form = err?.message ? localize(err.message) : (translate ? translate('formErrors.generic') : 'Something went wrong. Please try again.');
  // 409: the data changed under us (for example, places no longer available). Offer to try again.
  return { fields, form, retry: err?.status === 409 };
}

