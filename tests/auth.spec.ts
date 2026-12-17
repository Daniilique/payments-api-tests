import { test, expect, tc } from './support/fixtures';
import { paymentBody } from './support/data';
import { expectError, expectList } from './support/schemas';

test.describe('Authentication', () => {
  test('TC-01 Request without an API key is rejected', tc('TC-01'), async ({ request }) => {
    const res = await request.post('/v1/payments', { data: paymentBody() });
    const error = await expectError(res, 401, 'missing_api_key');
    expect(error.type).toBe('authentication_error');
  });

  test('TC-02 Malformed or live API key is rejected', tc('TC-02'), async ({ request }) => {
    for (const authorization of ['Bearer sk_test_abc', 'Bearer sk_live_abcdefgh12', 'sk_test_abcdefgh12']) {
      await test.step(`Authorization: ${authorization}`, async () => {
        await expectError(await request.get('/v1/payments', { headers: { Authorization: authorization } }), 401, 'invalid_api_key');
      });
    }
  });

  test('TC-03 Health check needs no key, and every response has a request id', tc('TC-03'), async ({ request, api }) => {
    const health = await request.get('/health');
    expect(health.status()).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });

    const ok = await api.listPayments();
    await expectList(ok);
    const denied = await request.get('/v1/payments');
    expect(denied.status()).toBe(401);

    const ids = [health, ok, denied].map((r) => r.headers()['request-id']);
    for (const id of ids) expect(id).toMatch(/^req_[A-Za-z0-9]{16}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
