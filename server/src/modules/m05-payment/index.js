module.exports = {
  name: 'M5 Payment and Refund',
  router: require('./routes'),
  // ENH-06: a paid booking's payment links are used up.
  listen: require('../../lib/once')(() => require('./paymentLink').listen()),
};
