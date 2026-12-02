module.exports = {
  name: 'M7 Customers',
  router: require('./routes'),
  // ENH-08 (KAN-113): saved-trip alerts when a package gets new dates or a lower price.
  listen: require('../../lib/once')(() => require('./savedTrips').listen()),
};
