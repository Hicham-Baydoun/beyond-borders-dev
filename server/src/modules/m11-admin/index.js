module.exports = {
  name: 'M11 Administration and Audit',
  router: require('./routes'),
  // FR-ADM-01: every event becomes one audit entry.
  listen: require('../../lib/once')(() => require('./audit').listen()),
};
