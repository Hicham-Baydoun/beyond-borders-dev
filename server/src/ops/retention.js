// NFR-REL-02 (KAN-79): backups are kept for 30 days, and a restore drill proves they work.
//
// cleanup(): deletes backup files older than 30 days (by the date in their name, which is the agency date they
// were made, not the file's modified time, which copies and syncs change). It never deletes the newest full
// backup, even when that is older than 30 days. Logs each file it deletes. M12 runs it daily at 02:30, after the
// full backup.
//
// restoreDrill(target): restores the newest backup into a SCRATCH database and counts the main tables. It refuses
// to restore into the database the app uses.
const fs = require('fs');
const path = require('path');
const env = require('../config/env');
const clock = require('../lib/clock');
const { localTime, addDays } = require('../lib/agencyTime');
const backup = require('./backup');

const KEEP_DAYS = 30;
const NAME = /^bbtms_(full|hourly)_(\d{4}-\d{2}-\d{2})(?:_(\d{2})00)?\.dump$/;

// [{ name, kind, date, hour, file }] for every backup file in BACKUP_DIR, oldest first.
function listBackups(dir = backup.backupDir()) {
  const out = [];
  for (const kind of Object.keys(backup.FOLDERS)) {
    const folder = path.join(dir, backup.FOLDERS[kind]);
    if (!fs.existsSync(folder)) continue;
    for (const name of fs.readdirSync(folder)) {
      const m = NAME.exec(name);
      if (m && m[1] === kind) out.push({ name, kind, date: m[2], hour: m[3] === undefined ? null : Number(m[3]), file: path.join(folder, name) });
    }
  }
  return out.sort((a, b) => `${a.date}${String(a.hour ?? 0).padStart(2, '0')}`.localeCompare(`${b.date}${String(b.hour ?? 0).padStart(2, '0')}`));
}

// Which files to delete: dated before the first of the last KEEP_DAYS days (today included), except the newest
// full backup. Pure, so TC-REL-02-02 is checked without touching the disk.
function expired(files, today, keepDays = KEEP_DAYS) {
  const firstKept = addDays(today, -(keepDays - 1));
  // The newest full backup by its date, whatever order the files come in.
  const newestFull = files.filter((f) => f.kind === 'full').reduce((best, f) => (!best || f.date > best.date ? f : best), null)?.name;
  return files.filter((f) => f.date < firstKept && f.name !== newestFull);
}

async function cleanup() {
  const dir = backup.backupDir();
  if (!dir) return { skipped: 'BACKUP_DIR is not set, so there is nothing to clean up.' };
  const files = listBackups(dir);
  const old = expired(files, localTime(clock.now()).date);
  for (const f of old) {
    fs.rmSync(f.file, { force: true });
    console.log(`[backup-cleanup] deleted ${f.name}`);
  }
  return { deleted: old.map((f) => f.name), kept: files.length - old.length };
}

// Same server and database name: the drill would overwrite live data.
function sameDatabase(a, b) {
  const x = new URL(a);
  const y = new URL(b);
  return x.hostname === y.hostname && (x.port || '5432') === (y.port || '5432') && x.pathname === y.pathname;
}

const DRILL_TABLES = ['customer', 'booking', 'traveler', 'payment', 'review', 'audit_log_entry'];

// Restores `file` (default: the newest backup, hourly or full) into targetUrl, then counts rows.
// Returns { file, restoredAt, counts: { booking: 12, ... } }.
async function restoreDrill(targetUrl, { file } = {}) {
  if (!targetUrl) throw new Error('Give the scratch database to restore into, for example postgresql://bbtms:bbtms@localhost:5432/bbtms_drill');
  if (sameDatabase(targetUrl, env.DATABASE_URL)) throw new Error('Refusing to restore into the database the app uses. Give a scratch database.');
  const source = file ?? listBackups().at(-1)?.file;
  if (!source) throw new Error('No backup file found in BACKUP_DIR.');
  const db = backup.connection(targetUrl);
  try {
    await backup.run(backup.pgTool('pg_restore'), ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--single-transaction', `--dbname=${db.dbname}`, source], { env: db.env, maxBuffer: 10 * 1024 * 1024 });
  } catch (err) {
    throw new Error(`pg_restore failed: ${String(err.stderr || err.message).trim()}`);
  }
  const sql = DRILL_TABLES.map((t) => `SELECT '${t}', count(*) FROM "${t}"`).join(' UNION ALL ');
  const { stdout } = await backup.run(backup.pgTool('psql'), ['-At', '-F', '\t', `--dbname=${db.dbname}`, '-c', sql], { env: db.env });
  const counts = Object.fromEntries(stdout.trim().split(/\r?\n/).map((l) => l.split('\t')).map(([t, n]) => [t, Number(n)]));
  return { file: path.basename(source), restoredAt: new Date().toISOString(), counts };
}

module.exports = { cleanup, restoreDrill, listBackups, expired, sameDatabase, KEEP_DAYS, DRILL_TABLES };
