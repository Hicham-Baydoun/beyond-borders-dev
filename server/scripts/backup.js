#!/usr/bin/env node
// Runs a backup by hand (FR-ADM-03): node scripts/backup.js full | hourly
// Uses DATABASE_URL, BACKUP_DIR and PG_BIN from server/.env (or the environment). M12 runs the same code on schedule.
const backup = require('../src/ops/backup');

const kind = process.argv[2];
if (!['full', 'hourly'].includes(kind)) {
  console.error('Usage: node scripts/backup.js full|hourly');
  process.exit(2);
}
backup
  .backup(kind)
  .then((r) => {
    console.log(JSON.stringify({ job: `backup-${kind}`, status: r.skipped ? 'skipped' : 'success', ...r }));
    process.exit(r.skipped ? 1 : 0);
  })
  .catch((err) => {
    console.error(JSON.stringify({ job: `backup-${kind}`, status: 'failed', error: err.message }));
    process.exit(1);
  });
