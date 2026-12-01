const { base32, token, matchStep } = require('../totp');
test('RFC 6238 SHA-1 test vector uses its final six digits and rejects old or replayed codes', () => {
  const key = Buffer.from('12345678901234567890');
  expect(base32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
  const code = token(key, 1);
  expect(code).toBe('287082');
  expect(matchStep(key, code, new Date(59000), -1)).toBe(1);
  expect(matchStep(key, code, new Date(59000), 1)).toBeNull();
  expect(matchStep(key, code, new Date(179000), -1)).toBeNull();
});
