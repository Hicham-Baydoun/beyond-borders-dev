const assert = require('node:assert/strict');
const check = global.test || require('node:test');
const { seriesDates } = require('../seriesDates');

check('weekly summer departures include both Fridays and use package duration', () => {
  const rows = seriesDates({ first: '2027-06-04', end: '2027-09-24', repeat: 'weekly' }, 7);
  assert.equal(rows.length, 17);
  assert.deepEqual(rows[16], { departureDate: '2027-09-24', returnDate: '2027-10-01' });
});
check('monthly departures retain the original day after a shorter month', () => {
  const rows = seriesDates({ first: '2028-01-31', count: 3, repeat: 'monthly' }, 2);
  assert.deepEqual(rows.map(r => r.departureDate), ['2028-01-31', '2028-02-29', '2028-03-31']);
});
check('every N days crosses the year boundary', () => {
  const rows = seriesDates({ first: '2027-12-30', count: 2, repeat: 'days', interval: 4 }, 2);
  assert.equal(rows[1].departureDate, '2028-01-03');
});
