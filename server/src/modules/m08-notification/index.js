// M8 listens to booking, payment, refund and document events (Table 9) and writes to the email outbox.
module.exports = {
  name: 'M8 Notification',
  router: require('./routes'),
  listen: require('../../lib/once')(() => require('./service').listen()),
};
