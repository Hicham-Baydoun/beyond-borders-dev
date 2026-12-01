// FR-ADM-03 (KAN-68): database backups. A daily full backup at 02:00 and an hourly backup, both `pg_dump` in
// custom format, written to BACKUP_DIR (a separate disk or mounted bucket, never the app server's own disk; SRS
// Section 5.6). Run by M12 jobs, or by hand: `node scripts/backup.js full|hourly`.
//
// Hourly option chosen (written down as the ticket asks): the "lighter" one. Each hourly file is a complete
// pg_dump rather than only the rows changed since the last run: at our size (a few MB) it costs little, and a
// restore needs ONE file, so the recovery point is the last full hour (NFR-REL-02). Moving to WAL archiving
// (WAL-G or pgBackRest) is the production upgrade path; see docs/operations/backups.md.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const clock = require('../lib/clock');
const env = require('../config/env');
const { localTime } = require('../lib/agencyTime');

const run = promisify(execFile);

const FOLDERS = { full: 'full', hourly: 'hourly' };

// Where pg_dump lives: on PATH, or in PG_BIN (for example C:\Program Files\PostgreSQL\16\bin on Windows).
const pgTool = (name) => (env.PG_BIN ? path.join(env.PG_BIN, name) : name);

// pg_dump does not understand Prisma's own URL options (schema, connection_limit...), and a password in the
// command line shows up in the process list. Returns the URL without both, and the password for PGPASSWORD.
function connection(databaseUrl = env.DATABASE_URL) {
  const url = new URL(databaseUrl);
  const password = decodeURIComponent(url.password);
  url.password = '';
  for (const prismaOnly of ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout', 'connect_timeout']) {
    url.searchParams.delete(prismaOnly);
  }
  return { dbname: url.toString(), env: { ...process.env, PGPASSWORD: password } };
}

// bbtms_full_2027-03-02.dump / bbtms_hourly_2027-03-02_1500.dump, in the agency's time zone.
function fileName(kind, now = clock.now()) {
  const { date, minutes } = localTime(now);
  if (kind === 'full') return `bbtms_full_${date}.dump`;
  return `bbtms_hourly_${date}_${String(Math.floor(minutes / 60)).padStart(2, '0')}00.dump`;
}

function backupDir() {
  if (!env.BACKUP_DIR) return null;
  return path.resolve(env.BACKUP_DIR);
}

// One backup. Written under a temporary name and renamed when complete, so a crash never leaves a file that
// looks finished. Returns { file, bytes, startedAt, finishedAt } for the job log; { skipped } without BACKUP_DIR.
async function backup(kind, { databaseUrl } = {}) {
  const dir = backupDir();
  if (!dir) return { skipped: 'BACKUP_DIR is not set, so no backup was made.' };
  const startedAt = clock.now();
  const folder = path.join(dir, FOLDERS[kind]);
  fs.mkdirSync(folder, { recursive: true });
  const target = path.join(folder, fileName(kind, startedAt));
  const partial = `${target}.partial`;
  const db = connection(databaseUrl);
  try {
    await run(pgTool('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges', `--file=${partial}`, `--dbname=${db.dbname}`], { env: db.env, maxBuffer: 10 * 1024 * 1024 });
    fs.renameSync(partial, target);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    throw new Error(`pg_dump failed: ${String(err.stderr || err.message).trim()}`);
  }
  const bytes = fs.statSync(target).size;
  if (!bytes) throw new Error(`The backup ${path.basename(target)} is empty.`);
  return { file: path.basename(target), bytes, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString() };
}

// The tables a backup holds, from `pg_restore --list` (TC-ADM-03-01: every BBTMS table is there).
async function tablesIn(file) {
  const { stdout } = await run(pgTool('pg_restore'), ['--list', file], { maxBuffer: 10 * 1024 * 1024 });
  return [...new Set(stdout.split('\n').map((l) => / TABLE DATA public (\S+) /.exec(l)?.[1]).filter(Boolean))].sort();
}

module.exports = {
  backup,
  fullBackup: () => backup('full'),
  hourlyBackup: () => backup('hourly'),
  tablesIn,
  fileName,
  connection,
  backupDir,
  pgTool,
  run,
  FOLDERS,
};
