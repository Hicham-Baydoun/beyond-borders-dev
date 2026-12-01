// M3 has no tables. Catalog supplies the bookable departure candidates.
const catalog = require('../m02-catalog/service');
module.exports = { candidates: catalog.searchCandidates };
