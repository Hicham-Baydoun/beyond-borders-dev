// OPS-02: addresses on a reserved test domain can never receive mail (RFC 2606 / RFC 6761). Testers on the live site
// have @bbtravel.test accounts; the outbox records their emails as handled instead of sending them.
const RESERVED_TLDS = new Set(['test', 'example', 'invalid', 'localhost']);

// True when the address's domain ends in a reserved top-level domain: "a@bbtravel.test", "a@x.example".
// "a@testing.com" and "a@test.com" are real domains and are not matched. Accepts "Name <a@x.test>" too.
function isReservedTestAddress(address) {
  if (typeof address !== 'string') return false;
  const at = address.lastIndexOf('@');
  if (at === -1) return false;
  const domain = address
    .slice(at + 1)
    .trim()
    .replace(/>$/, '')
    .replace(/\.$/, '')
    .toLowerCase();
  const tld = domain.split('.').pop();
  return RESERVED_TLDS.has(tld);
}

module.exports = { isReservedTestAddress, RESERVED_TLDS };
