module.exports = {
  name: 'M11 Administration and Audit',
  router: require('./routes'),
  // FR-ADM-01: every event becomes one audit entry. ALERT-01: late or wrong payments and failed refunds become alerts.
  listen: require('../../lib/once')(() => {
    require('./audit').listen();
    require('./alerts').listen();
  }),
};
