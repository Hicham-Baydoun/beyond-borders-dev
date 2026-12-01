#!/usr/bin/env node
// NFR-REL-02 by hand:
//   node scripts/retention.js cleanup                      delete backups older than 30 days (never the newest full)
//   node scripts/retention.js drill <scratch-db-url> [file] restore the newest backup into a scratch database
const retention = require('../src/ops/retention');

const [command, target, file] = process.argv.slice(2);
const done = (r) => {
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.skipped ? 1 : 0);
};
const failed = (err) => {
  console.error(err.message);
  process.exit(1);
};
if (command === 'cleanup') retention.cleanup().then((r) => done({ job: 'backup-cleanup', ...r }), failed);
else if (command === 'drill' && target) retention.restoreDrill(target, { file }).then(done, failed);
else {
  console.error('Usage: node scripts/retention.js cleanup | drill <scratch database URL> [backup file]');
  process.exit(2);
}
