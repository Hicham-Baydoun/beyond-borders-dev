const { badRequest } = require('../../lib/errors');

async function verify(req, _res, next) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return next();
  const token = req.body?.challengeToken;
  const invalid = () => badRequest('Complete the verification and submit the form again.');
  if (typeof token !== 'string' || !token || token.length > 2048) return next(invalid());
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', body: new URLSearchParams({ secret, response: token }), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !(await response.json()).success) return next(invalid());
    return next();
  } catch { return next(invalid()); }
}
module.exports = verify;
