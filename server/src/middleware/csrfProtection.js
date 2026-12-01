// CSRF protection (NFR-SEC-01): a request that changes something must come from this site. The session cookie is
// SameSite=Lax, so browsers already leave it off cross-site POSTs; this is the second lock.
// - Browsers send Sec-Fetch-Site on every request: only 'same-origin' (and 'none', typed by the user) pass.
// - Older browsers send Origin on every POST: its host must be this server's host.
// - A request with neither header (server to server: the Stripe webhook, scripts, tests) carries no browser cookie,
//   so it cannot ride on a customer's session: it passes, and the route's own checks apply.
// Used like other CSRF middleware: app.use(csrfProtection()).
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const MSG = 'This request came from another website, so it was refused. Open Beyond Borders directly and try again.';

function sameHost(origin, host) {
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function csrfProtection() {
  return function refuseCrossSiteChanges(req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();
    const site = req.get('sec-fetch-site');
    if (site) return site === 'same-origin' || site === 'none' ? next() : res.status(403).json({ error: MSG });
    const origin = req.get('origin');
    if (!origin || sameHost(origin, req.get('host'))) return next();
    return res.status(403).json({ error: MSG });
  };
}

module.exports = csrfProtection;
