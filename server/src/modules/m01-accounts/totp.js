const crypto = require('node:crypto');
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(bytes) {
  const bits = [...bytes].map(n => n.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{1,5}/g).map(group => alphabet[parseInt(group.padEnd(5, '0'), 2)]).join('');
}
function token(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = crypto.createHmac('sha1', secret).update(counter).digest();
  const offset = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}
function matchStep(secret, code, now, previous) {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now.getTime() / 30000);
  for (const n of [step, step - 1, step + 1]) {
    if (n > previous && crypto.timingSafeEqual(Buffer.from(token(secret, n)), Buffer.from(code))) return n;
  }
  return null;
}
module.exports = { base32, token, matchStep };
