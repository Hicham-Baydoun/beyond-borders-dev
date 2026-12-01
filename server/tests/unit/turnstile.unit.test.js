const verify = require('../../src/modules/m01-accounts/turnstile');
const original = process.env.TURNSTILE_SECRET_KEY;
afterEach(() => { if (original === undefined) delete process.env.TURNSTILE_SECRET_KEY; else process.env.TURNSTILE_SECRET_KEY = original; jest.restoreAllMocks(); });
test('configured protection rejects missing and invalid tokens', async () => {
  process.env.TURNSTILE_SECRET_KEY = 'unit-test';
  const next = jest.fn();
  await verify({ body: {} }, {}, next);
  expect(next.mock.calls[0][0].status).toBe(400);
  jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ success: false }) });
  await verify({ body: { challengeToken: 'invalid' } }, {}, next);
  expect(next.mock.calls[1][0].status).toBe(400);
});
