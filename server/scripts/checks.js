#!/usr/bin/env node
// Safety and database checks.
//
//   npm run check:safety     configuration only (no database): production settings, Stripe keys, HTTPS, secrets
//   npm run check:db         data consistency, READ ONLY: places, money, statuses, staff, passports, jobs, migrations
//   npm run check:all        both
//
// Options: --json (machine-readable), --samples=N (rows shown per problem, default 5).
// Exit code 1 when an 'error' check fails, so it can stop a deploy; warnings never fail it.
// The database checks use DATABASE_URL from server/.env (or the environment). They never write.
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const args = process.argv.slice(2);
const what = args.find((a) => !a.startsWith('--')) ?? 'all';
const json = args.includes('--json');
const samples = Number(args.find((a) => a.startsWith('--samples='))?.split('=')[1] ?? 5);

const ICON = { pass: 'OK  ', error: 'FAIL', warning: 'WARN' };

function print(section, results) {
  console.log(`\n${section}`);
  for (const r of results) {
    console.log(`  [${r.ok ? ICON.pass : ICON[r.level]}] ${r.title}${r.count ? ` (${r.count})` : ''}`);
    if (!r.ok) {
      console.log(`         ${r.hint}`);
      for (const s of r.samples ?? []) console.log(`         - ${JSON.stringify(s)}`);
    }
  }
}

async function main() {
  if (!['safety', 'db', 'all'].includes(what)) {
    console.error('Usage: node scripts/checks.js [safety|db|all] [--json] [--samples=N]');
    process.exit(2);
  }
  const report = {};

  if (what !== 'db') {
    const { runSafetyChecks } = require('../src/lib/checks/safety');
    report.safety = runSafetyChecks(process.env);
  }

  // The database part loads config/env.js, which stops on invalid settings: run it only when they are valid.
  if (what !== 'safety' && !(report.safety && report.safety.find((r) => r.id === 'env-valid' && !r.ok))) {
    const prisma = require('../src/lib/prisma');
    const { runDatabaseChecks } = require('../src/lib/checks/database');
    const clock = require('../src/lib/clock');
    const started = Date.now();
    try {
      report.database = await runDatabaseChecks(prisma, { now: clock.now(), sampleLimit: samples });
      report.databaseMs = Date.now() - started;
    } catch (err) {
      report.database = [{ id: 'connect', level: 'error', ok: false, title: 'The database answers', count: 1, samples: [], hint: err.message.split('\n').slice(-1)[0] }];
    } finally {
      await prisma.$disconnect();
    }
  }

  const all = [...(report.safety ?? []), ...(report.database ?? [])];
  const errors = all.filter((r) => !r.ok && r.level === 'error').length;
  const warnings = all.filter((r) => !r.ok && r.level === 'warning').length;

  if (json) {
    console.log(JSON.stringify({ ...report, errors, warnings }, null, 2));
  } else {
    if (report.safety) print('Safety checks (configuration)', report.safety);
    if (report.database) print(`Database checks (read only${report.databaseMs ? `, ${report.databaseMs} ms` : ''})`, report.database);
    console.log(`\n${all.length - errors - warnings} passed, ${errors} failed, ${warnings} warning${warnings === 1 ? '' : 's'}.`);
  }
  process.exitCode = errors ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
