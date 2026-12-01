const { spawnSync } = require('node:child_process');
const { beforeSend, capture } = require('./sentry');

// Node exits immediately after an uncaught exception. A bounded child gets time to deliver the
// rejection while the original process still follows Node's normal shutdown policy.
module.exports = function reportRejection(error) {
  const safe = beforeSend({ source: 'rejection', name: error?.name, stack: error?.stack }, process.env.RENDER_GIT_COMMIT || process.env.SENTRY_RELEASE, process.env.NODE_ENV);
  const item = safe.exception.values[0];
  const stack = item.stacktrace.frames.slice().reverse().map(f => f.filename + ':' + f.lineno + ':' + f.colno).join('\n');
  spawnSync(process.execPath, [__filename], { input: JSON.stringify({ name: item.type, stack }), timeout: 3500, stdio: ['pipe', 'ignore', 'ignore'] });
};

if (require.main === module) {
  const error = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
  void capture('rejection', error);
}
