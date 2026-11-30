// Agency dates and times (env.TIME_ZONE, Asia/Beirut by default), for every module that needs
// "which day is it at the agency": reports, maintenance windows, booking cut-offs.
const env = require('../config/env');
const clock = require('./clock');

// Local calendar date ('YYYY-MM-DD') and minutes after midnight of an instant, in the agency's time zone.
function localTime(date, timeZone = env.TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

// Today at the agency, as 'YYYY-MM-DD', from the staging clock.
const agencyToday = () => localTime(clock.now()).date;

// The instant an agency calendar day starts (00:00 in env.TIME_ZONE), for "from"/"to" date filters.
function agencyDayStart(iso, timeZone = env.TIME_ZONE) {
  const guess = new Date(`${iso}T00:00:00Z`);
  const local = localTime(guess, timeZone);
  const offsetMs = Date.parse(`${local.date}T00:00:00Z`) + local.minutes * 60_000 - guess.getTime();
  return new Date(guess.getTime() - offsetMs);
}

// 'YYYY-MM-DD' plus n calendar days.
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

module.exports = { localTime, agencyToday, agencyDayStart, addDays };
