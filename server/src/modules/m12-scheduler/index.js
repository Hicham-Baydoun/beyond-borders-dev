// M12 runs the timed jobs of SRS Section 5.4. Each job is a thin call to the owning module's service;
// the scheduler holds no business rules.
//
// - A job does not start while its previous run is still going (in-memory flag; a Postgres advisory lock
//   would be needed with more than one server).
// - Every run logs its start, end, result and errors.
// - Testers run any job on demand: POST /api/v1/test/jobs/:name/run (staging only, see app.js).
//
// A job whose service function is not built yet logs which ticket brings it, instead of failing.
const cron = require('node-cron');
const env = require('../../config/env');

// call(): the service function, looked up when the job runs (modules load in any order).
const fromService = (modulePath, fn, ticket) => async () => {
  const service = require(modulePath);
  if (typeof service[fn] !== 'function') return { skipped: `${fn}() arrives with ${ticket}` };
  return service[fn]();
};

const jobs = [
  { name: 'expire-holds', schedule: '* * * * *', run: fromService('../m04-booking/service', 'expireHolds', 'FR-BKG-08 (KAN-42)') },
  { name: 'expire-waitlist-offers', schedule: '*/10 * * * *', run: fromService('../m04-booking/service', 'expireWaitlistOffers', 'ENH-01 (KAN-106)') },
  { name: 'retry-emails', schedule: '*/10 * * * *', run: fromService('../m08-notification/service', 'sendDue', 'FR-NOT-01 (KAN-56)') },
  {
    name: 'complete-bookings',
    schedule: '5 0 * * *',
    runAtStartup: true,
    run: fromService('../m04-booking/service', 'completeFinishedTrips', 'FR-BKG-09 (KAN-43)'),
  },
  { name: 'send-reminders', schedule: '0 8 * * *', run: fromService('../m08-notification/service', 'sendDepartureReminders', 'FR-NOT-04 (KAN-59)') },
  { name: 'review-reminders', schedule: '30 8 * * *', run: fromService('../m08-notification/service', 'sendReviewReminders', 'ENH-09 (KAN-114)') },
  { name: 'passport-reminders', schedule: '45 8 * * *', run: fromService('../m08-notification/service', 'sendPassportReminders', 'ENH-07 (KAN-112)') },
  { name: 'monthly-reports', schedule: '0 8 1 * *', run: fromService('../m10-reports/monthly', 'sendMonthly', 'KAN-120') },
  // ENH-08: saved-trip alerts for prices that drop without a catalog change (a discount whose first day comes later).
  { name: 'saved-trip-prices', schedule: '0 9 * * *', run: fromService('../m07-customers/service', 'checkSavedTripPrices', 'ENH-08 (KAN-113)') },
  // FR-ADM-03 (KAN-68): backups to BACKUP_DIR (skipped when it is not set). Not business rules, so not a module.
  { name: 'backup-full', schedule: '0 2 * * *', run: () => require('../../ops/backup').fullBackup() },
  { name: 'backup-hourly', schedule: '0 * * * *', run: () => require('../../ops/backup').hourlyBackup() },
  // NFR-REL-02 (KAN-79): keep 30 days of backups, after the daily full backup.
  { name: 'backup-cleanup', schedule: '30 2 * * *', run: () => require('../../ops/retention').cleanup() },
];

const running = new Set();

// Returns { name, status: 'done' | 'skipped' | 'busy' | 'failed', result?, error?, ms }.
async function runJob(job) {
  if (running.has(job.name)) return { name: job.name, status: 'busy', ms: 0 };
  running.add(job.name);
  const started = Date.now();
  if (env.NODE_ENV !== 'test') console.log(`[job] ${job.name} started`);
  try {
    const result = await job.run();
    const status = result?.skipped ? 'skipped' : 'done';
    const outcome = { name: job.name, status, result, ms: Date.now() - started };
    if (env.NODE_ENV !== 'test') console.log(`[job] ${job.name} ${status} in ${outcome.ms} ms`, result ?? '');
    return outcome;
  } catch (err) {
    console.error(`[job] ${job.name} failed:`, err);
    return { name: job.name, status: 'failed', error: err.message, ms: Date.now() - started };
  } finally {
    running.delete(job.name);
  }
}

// For the staging route and tests. Returns null for an unknown job name.
const runJobByName = (name) => {
  const job = jobs.find((j) => j.name === name);
  return job ? runJob(job) : null;
};

module.exports = {
  name: 'M12 Scheduler',
  jobs,
  runJob,
  runJobByName,
  register() {
    if (env.NODE_ENV === 'test') return;
    for (const job of jobs) {
      // In the agency's time zone: "02:00" is 02:00 in Beirut whatever the server clock is set to.
      cron.schedule(job.schedule, () => runJob(job), { timezone: env.TIME_ZONE });
      if (job.runAtStartup) runJob(job);
    }
  },
};
