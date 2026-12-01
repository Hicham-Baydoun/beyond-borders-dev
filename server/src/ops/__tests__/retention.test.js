// NFR-REL-02 (KAN-79): 30 days of backups, and a restore drill that proves at most 1 hour of data is lost.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const env = require('../../config/env');
const clock = require('../../lib/clock');
const prisma = require('../../lib/prisma');
const { addDays } = require('../../lib/agencyTime');
const backup = require('../backup');
const retention = require('../retention');

afterEach(() => clock.reset());

const file = (kind, date, hour) => ({ kind, date, hour: hour ?? null, name: kind === 'full' ? `bbtms_full_${date}.dump` : `bbtms_hourly_${date}_${String(hour).padStart(2, '0')}00.dump` });

describe('NFR-REL-02 keeping 30 days', () => {
  test('TC-REL-02-02: with 35 days of files, the clean-up keeps exactly the last 30 days', () => {
    const today = '2027-03-31';
    const days = Array.from({ length: 35 }, (_, i) => addDays(today, -i));
    const files = days.flatMap((d) => [file('full', d), file('hourly', d, 14)]);
    const gone = retention.expired(files, today);
    const keptDays = [...new Set(files.filter((f) => !gone.includes(f)).map((f) => f.date))].sort();
    expect(keptDays).toHaveLength(30);
    expect(keptDays[0]).toBe('2027-03-02');
    expect(keptDays.at(-1)).toBe(today);
    expect(gone).toHaveLength(10); // 5 old days x (full + hourly)
  });

  test('the newest full backup is never deleted, even older than 30 days', () => {
    const files = [file('full', '2027-01-01'), file('hourly', '2027-01-01', 9), file('hourly', '2027-03-30', 9)];
    expect(retention.expired(files, '2027-03-31').map((f) => f.name)).toEqual(['bbtms_hourly_2027-01-01_0900.dump']);
  });

  test('on disk: old files are deleted and logged, other files in the folder are left alone', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbtms-retention-'));
    const saved = env.BACKUP_DIR;
    env.BACKUP_DIR = dir;
    try {
      fs.mkdirSync(path.join(dir, 'full'));
      fs.mkdirSync(path.join(dir, 'hourly'));
      for (const n of ['bbtms_full_2027-02-01.dump', 'bbtms_full_2027-03-30.dump', 'notes.txt']) fs.writeFileSync(path.join(dir, 'full', n), 'x');
      fs.writeFileSync(path.join(dir, 'hourly', 'bbtms_hourly_2027-02-01_1000.dump'), 'x');
      clock.setNow('2027-03-31T08:00:00Z');
      jest.spyOn(console, 'log').mockImplementation(() => {});
      const r = await retention.cleanup();
      expect(r.deleted.sort()).toEqual(['bbtms_full_2027-02-01.dump', 'bbtms_hourly_2027-02-01_1000.dump']);
      expect(fs.readdirSync(path.join(dir, 'full')).sort()).toEqual(['bbtms_full_2027-03-30.dump', 'notes.txt']);
      expect(console.log).toHaveBeenCalledWith('[backup-cleanup] deleted bbtms_full_2027-02-01.dump');
    } finally {
      env.BACKUP_DIR = saved;
      jest.restoreAllMocks();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the drill refuses to restore into the database the app uses', async () => {
    await expect(retention.restoreDrill(env.DATABASE_URL)).rejects.toThrow(/Refusing/);
    expect(retention.sameDatabase('postgresql://a@h:5432/x', 'postgresql://b@h/x?schema=public')).toBe(true);
    expect(retention.sameDatabase('postgresql://a@h:5432/x', 'postgresql://a@h:5432/x_drill')).toBe(false);
  });
});

// The drill needs pg_restore and psql, of the SAME major version as the database server: a newer pg_dump writes
// settings (for example transaction_timeout in 17) that an older server refuses on restore.
function toolsMatchServer() {
  try {
    const tool = Number(/(\d+)\./.exec(execFileSync(backup.pgTool('pg_restore'), ['--version']).toString())[1]);
    const db = backup.connection(env.DATABASE_URL);
    const server = Math.floor(Number(execFileSync(backup.pgTool('psql'), ['-At', `--dbname=${db.dbname}`, '-c', 'SHOW server_version_num'], { env: db.env }).toString()) / 10000);
    return tool === server;
  } catch {
    return false;
  }
}
const hasTools = toolsMatchServer();

(hasTools ? describe : describe.skip)('TC-REL-02-01 restore drill on the test database', () => {
  const scratchUrl = (() => {
    const u = new URL(env.DATABASE_URL);
    u.pathname = '/bbtms_drill';
    u.search = '';
    return u.toString();
  })();
  let dir;
  let saved;
  beforeAll(() => {
    saved = env.BACKUP_DIR;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bbtms-drill-'));
    env.BACKUP_DIR = dir;
    // A scratch database next to the test one (created once; the drill replaces its contents).
    const admin = backup.connection(Object.assign(new URL(env.DATABASE_URL), { pathname: '/postgres', search: '' }).toString());
    const exists = execFileSync(backup.pgTool('psql'), ['-At', `--dbname=${admin.dbname}`, '-c', "SELECT 1 FROM pg_database WHERE datname = 'bbtms_drill'"], { env: admin.env }).toString().trim();
    if (!exists) execFileSync(backup.pgTool('psql'), [`--dbname=${admin.dbname}`, '-c', 'CREATE DATABASE bbtms_drill'], { env: admin.env, stdio: 'ignore' });
  });
  afterAll(async () => {
    env.BACKUP_DIR = saved;
    fs.rmSync(dir, { recursive: true, force: true });
    await prisma.systemSetting.deleteMany({ where: { key: { startsWith: 'drill-' } } });
    await prisma.$disconnect();
  });

  test('changes before the 15:00 backup are restored; only changes after it are lost', async () => {
    // Rows written at 13:50, 14:20 and 14:55 (system_setting rows: small, no foreign keys), then the 15:00 backup,
    // then a change at 15:20 that the backup cannot have.
    const mark = Date.now().toString(36);
    for (const at of ['1350', '1420', '1455']) await prisma.systemSetting.create({ data: { key: `drill-${mark}-${at}`, value: at } });
    clock.setNow('2027-03-02T13:00:00Z'); // 15:00 in Beirut
    const hourly = await backup.hourlyBackup();
    await prisma.systemSetting.create({ data: { key: `drill-${mark}-1520`, value: '1520' } });

    const r = await retention.restoreDrill(scratchUrl, { file: path.join(dir, 'hourly', hourly.file) });
    expect(r.file).toBe('bbtms_hourly_2027-03-02_1500.dump');
    for (const t of retention.DRILL_TABLES) expect(typeof r.counts[t]).toBe('number');

    const db = backup.connection(scratchUrl);
    const keys = execFileSync(backup.pgTool('psql'), ['-At', `--dbname=${db.dbname}`, '-c', `SELECT key FROM system_setting WHERE key LIKE 'drill-${mark}-%' ORDER BY key`], { env: db.env })
      .toString()
      .trim()
      .split(/\r?\n/);
    expect(keys).toEqual([`drill-${mark}-1350`, `drill-${mark}-1420`, `drill-${mark}-1455`]);
  });
});
