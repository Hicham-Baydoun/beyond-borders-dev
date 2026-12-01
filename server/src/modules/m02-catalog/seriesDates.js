const DAY = 86400000;
const iso = d => d.toISOString().slice(0, 10);

function seriesDates({ first, repeat, interval = 1, end, count }, duration) {
  const start = new Date(first + 'T00:00:00Z');
  const dates = [];
  for (let i = 0; i < (count ?? Infinity); i++) {
    let date;
    if (repeat === 'monthly') {
      const month = start.getUTCMonth() + i;
      const last = new Date(Date.UTC(start.getUTCFullYear(), month + 1, 0)).getUTCDate();
      date = new Date(Date.UTC(start.getUTCFullYear(), month, Math.min(last, start.getUTCDate())));
    } else {
      date = new Date(+start + i * DAY * (repeat === 'weekly' ? 7 : interval));
    }
    if (end && iso(date) > end) break;
    if (dates.length === 500) throw new RangeError('A series can contain up to 500 dates.');
    dates.push({ departureDate: iso(date), returnDate: iso(new Date(+date + duration * DAY)) });
  }
  return dates;
}

module.exports = { seriesDates };
