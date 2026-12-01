module.exports = {
  name: 'M4 Booking',
  router: require('./routes'),
  // ENH-01: offer freed places to the waiting list when a booking is cancelled or a hold expires.
  listen: require('../../lib/once')(() => require('./waitlist').listen()),
};
