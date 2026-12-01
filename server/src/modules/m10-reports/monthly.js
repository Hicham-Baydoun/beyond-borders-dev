const { agencyToday, addDays } = require('../../lib/agencyTime');
const accounts = require('../m01-accounts/service');
const { queue } = require('../m08-notification/service');
const storage = require('../../adapters/storage');
const { sales, profit, occupancy, periodRange } = require('./service');
const { toPdf } = require('./export');

async function sendMonthly() {
  const today = agencyToday();
  const period = periodRange('lastMonth', today);
  const month = period.from.slice(0, 7);
  let queued = 0;
  for (const user of await accounts.reportRecipients()) {
    const [revenue, pnl, upcoming] = await Promise.all([
      sales(user, period), profit(user, period), occupancy(user, { from: today, to: addDays(today, 30) }),
    ]);
    const filename = 'Monthly-report-' + month + '.pdf';
    const path = await storage.save('reports', toPdf(revenue, pnl, upcoming), '.pdf');
    const row = await queue({ to: user.email, subject: 'Beyond Borders monthly report — ' + month,
      html: '<p>Your monthly financial and departure report is attached.</p>',
      attachments: [{ filename, path }], dedupeKey: 'monthly-report:' + month + ':' + user.id });
    if (row) queued++;
    else await storage.remove(path);
  }
  return { queued };
}
module.exports = { sendMonthly };
