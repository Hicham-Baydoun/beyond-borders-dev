const { beforeSend, capture } = require('../../src/lib/sentry');
test('allowlisted events drop customer data even inside exception text, URLs or unknown nested fields', () => {
  const secret = 'AB1234567';
  const sample = { source: 'mail', name: secret, code: 'EAUTH', message: 'person@example.test +96170123456', request: { cookies: secret, body: { token: secret } }, user: { passport: secret }, stack: 'Error: ' + secret + '\n at /server/src/' + secret + '.js:1:2' };
  const event = beforeSend(sample, '0123456789abcdef', 'test');
  expect(JSON.stringify(event)).not.toMatch(/AB1234567|person@|96170123456|cookies|token|passport/);
  expect(event.tags.smtp_reason).toBe('EAUTH');
  expect(event.release).toBe('0123456789abcdef');
});
test('no DSN disables delivery; a configured DSN sends only a sanitized envelope', async () => {
  const send = jest.fn().mockResolvedValue({ ok: true });
  await expect(capture('server', new Error('private'), {}, send)).resolves.toBe(false);
  expect(send).not.toHaveBeenCalled();
  await expect(capture('server', new Error('private'), { SENTRY_DSN: 'https://public@errors.example/12', SENTRY_RELEASE: '0123456789abcdef' }, send)).resolves.toBe(true);
  expect(send.mock.calls[0][0].pathname).toBe('/api/12/envelope/');
  expect(send.mock.calls[0][1].body).not.toContain('private');
});
