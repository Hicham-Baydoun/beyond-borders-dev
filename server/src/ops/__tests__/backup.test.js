// FR-ADM-03 (KAN-68): backups. The file names and connection handling are checked everywhere; the real pg_dump run
// only where pg_dump is installed (set PG_BIN on Windows), against the TEST database, never the shared one.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const env = require('../../config/env');
const clock = require('../../lib/clock');
const backup = require('../backup');

afterEach(() => clock.reset());

describe('FR-ADM-03 backup files', () => {
  test('names follow the agency calendar: full per day, hourly per hour', () => {
    // 23:30 UTC on 1 March is 01:30 on 2 March in Beirut.
    expect(backup.fileName('full', new Date('2027-03-01T23:30:00Z'))).toBe('bbtms_full_2027-03-02.dump');
    expect(backup.fileName('hourly', new Date('2027-03-02T13:00:00Z'))).toBe('bbtms_hourly_2027-03-02_1500.dump');
  });

  test('the password never goes on the command line, and Prisma-only URL options are removed', () => {
    const c = backup.connection('postgresql://bbtms:s3cr%40t@db.example:5432/bbtms?schema=public&sslmode=require&connection_limit=5');
    expect(c.dbname).toBe('postgresql://bbtms@db.example:5432/bbtms?sslmode=require');
    expect(c.env.PGPASSWORD).toBe('s3cr@t');
  });

  test('without BACKUP_DIR nothing is written and the job says why', async () => {
    const saved = env.BACKUP_DIR;
    env.BACKUP_DIR = undefined;
    try {
      expect(await backup.fullBackup()).toEqual({ skipped: 'BACKUP_DIR is not set, so no backup was made.' });
    } finally {
      env.BACKUP_DIR = saved;
    }
  });
});

let hasPgDump = true;
try {
  execFileSync(backup.pgTool('pg_dump'), ['--version'], { stdio: 'ignore' });
} catch {
  hasPgDump = false;
}

(hasPgDump ? describe : describe.skip)('TC-ADM-03-01 a real backup of the test database', () => {
  let dir;
  let saved;
  beforeAll(() => {
    saved = env.BACKUP_DIR;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbtms-backup-'));
    env.BACKUP_DIR = dir;
  });
  afterAll(() => {
    env.BACKUP_DIR = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('the full backup exists, is not empty and holds every BBTMS table', async () => {
    clock.setNow('2027-03-02T00:00:00Z'); // 02:00 in Beirut
    const r = await backup.fullBackup();
    expect(r.file).toBe('bbtms_full_2027-03-02.dump');
    expect(r.bytes).toBeGreaterThan(0);
    const file = path.join(dir, 'full', r.file);
    expect(fs.existsSync(`${file}.partial`)).toBe(false);
    const tables = await backup.tablesIn(file);
    for (const t of ['booking', 'traveler', 'payment', 'customer', 'staff_user', 'departure', 'package', 'audit_log_entry', 'email_message', 'review']) {
      expect(tables).toContain(t);
    }
  });

  test('the hourly backup is named by the hour', async () => {
    clock.setNow('2027-03-02T13:00:00Z');
    expect((await backup.hourlyBackup()).file).toBe('bbtms_hourly_2027-03-02_1500.dump');
  });
});
