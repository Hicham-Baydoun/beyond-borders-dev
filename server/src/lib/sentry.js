const { randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');
const path = require('node:path');
const clock = require('./clock');

const sources = { server: 'Unexpected server error', browser: 'React rendering failed', rejection: 'Unhandled promise rejection', mail: 'Email could not be sent' };
const reasons = new Set(['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ECONNREFUSED', 'EDNS', 'EENVELOPE', 'EMESSAGE', 'ESOCKET', 'ENOTFOUND']);
const types = new Set(['TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'Error']);
const serverRoot = path.resolve(__dirname, '..');
const assetRoot = path.resolve(__dirname, '../../../client/dist/assets');

// Rebuild the event from known values. Free-text errors, component props and request metadata can contain customer data.
function beforeSend(event, release, environment) {
  if (!Object.hasOwn(sources, event.source)) return null;
  const browser = event.source === 'browser';
  const frames = [];
  for (const line of String(event.stack || '').slice(0, 8000).split('\n').slice(0, 32)) {
    const match = line.replace(/\\/g, '/').match(browser
      ? /\/assets\/([a-zA-Z0-9_-]+\.js):(\d{1,7}):(\d{1,7})\)?$/
      : /\/server\/src\/([\w./-]+\.js):(\d{1,7}):(\d{1,7})\)?$/);
    if (!match) continue;
    const [, file, row, col] = match;
    const root = browser ? assetRoot : serverRoot;
    const real = path.resolve(root, file);
    if (!real.startsWith(root + path.sep) || !existsSync(real)) continue;
    const filename = (browser ? 'app:///assets/' : 'app:///server/src/') + path.relative(root, real).split(path.sep).join('/');
    frames.push({ filename, abs_path: filename, lineno: Number(row), colno: Number(col), in_app: true });
  }
  const reason = event.source === 'mail' && reasons.has(event.code) ? event.code : undefined;
  return {
    event_id: randomUUID().replace(/-/g, ''), timestamp: clock.now().toISOString(),
    platform: browser ? 'javascript' : 'node', level: event.source === 'mail' ? 'warning' : 'error',
    release: /^[a-f0-9]{7,64}$/i.test(release || '') ? release : undefined,
    environment: ['development', 'test', 'production', 'staging'].includes(environment) ? environment : 'development',
    tags: { source: event.source, ...(reason && { smtp_reason: reason }) },
    exception: { values: [{ type: types.has(event.name) ? event.name : 'Error',
      value: sources[event.source] + (reason ? ' (' + reason + ')' : ''), stacktrace: { frames: frames.reverse() } }] },
  };
}

async function capture(source, error = {}, vars = process.env, send = fetch) {
  if (!vars.SENTRY_DSN) return false;
  try {
    const dsn = new URL(vars.SENTRY_DSN);
    const parts = dsn.pathname.split('/').filter(Boolean);
    const project = parts.pop();
    if (dsn.protocol !== 'https:' || !dsn.username || !/^\d+$/.test(project)) return false;
    const event = beforeSend({ source, stack: error?.stack, name: error?.name, code: error?.code },
      vars.RENDER_GIT_COMMIT || vars.SENTRY_RELEASE || vars.GITHUB_SHA, vars.NODE_ENV);
    if (!event) return false;
    const url = new URL('/' + [...parts, 'api', project, 'envelope', ''].join('/'), dsn.origin);
    const headers = { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': 'Sentry sentry_version=7, sentry_key=' + dsn.username };
    const body = [JSON.stringify({ event_id: event.event_id }), '{"type":"event"}', JSON.stringify(event), ''].join('\n');
    const response = await send(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(2500), redirect: 'error' });
    return response.ok;
  } catch { return false; }
}

module.exports = { beforeSend, capture };
