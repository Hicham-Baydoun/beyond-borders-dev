module.exports = {
  name: 'M5 Payment and Refund',
  router: require('./routes'),
  // ENH-06: a paid booking's payment links are used up. Cash at a branch: a booking that stops waiting for payment
  // closes its waiting cash request.
  listen: require('../../lib/once')(() => {
    require('./paymentLink').listen();
    require('./cashCode').listen();
  }),
};
