import { test, expect, tc } from './support/fixtures';
import { newIdempotencyKey, paymentBody } from './support/data';
import { expectError, expectList, expectPayment } from './support/schemas';

test.describe('Idempotency', () => {
  test('TC-29 A retry with the same Idempotency-Key returns the same payment and charges once', tc('TC-29'), async ({ api }) => {
    const body = paymentBody();
    const key = newIdempotencyKey();
    const first = await api.createPayment(body, { idempotencyKey: key });
    const created = await expectPayment(first);

    await test.step('Retry with the same key', async () => {
      const retry = await api.createPayment(body, { idempotencyKey: key });
      expect(retry.status()).toBe(201);
      expect(retry.headers()['idempotent-replayed']).toBe('true');
      expect(await retry.json()).toEqual(created);
    });

    await test.step('Two requests with a new key at the same moment', async () => {
      const other = newIdempotencyKey();
      const pair = await Promise.all([api.createPayment(body, { idempotencyKey: other }), api.createPayment(body, { idempotencyKey: other })]);
      const [a, b] = await Promise.all(pair.map((r) => expectPayment(r)));
      expect(a.id).toBe(b.id);
    });

    expect((await expectList(await api.listPayments())).data).toHaveLength(2);
  });

  test('TC-30 The same key with a different request is rejected', tc('TC-30'), async ({ api }) => {
    const key = newIdempotencyKey();
    await expectPayment(await api.createPayment(paymentBody({ amount: 2000 }), { idempotencyKey: key }));
    const error = await expectError(await api.createPayment(paymentBody({ amount: 3000 }), { idempotencyKey: key }), 409, 'idempotency_key_reused');
    expect(error.type).toBe('idempotency_error');
    expect((await expectList(await api.listPayments())).data).toHaveLength(1);
  });

  test('TC-31 Idempotency keys belong to one merchant', tc('TC-31'), async ({ newMerchant }) => {
    // Seeded bug: the server stores idempotency keys without the merchant, so merchant B gets
    // merchant A's stored response. Fix in src/app.ts: key the slot by `${apiKey}:${idemKey}`.
    test.fail(true, "Seeded bug: idempotency keys aren't scoped to the merchant");
    const a = newMerchant(), b = newMerchant();
    const key = newIdempotencyKey();
    const body = paymentBody();

    const paymentA = await expectPayment(await a.createPayment(body, { idempotencyKey: key }));
    const resB = await b.createPayment(body, { idempotencyKey: key });
    const paymentB = await expectPayment(resB);

    expect(resB.headers()['idempotent-replayed']).toBeUndefined();
    expect(paymentB.id).not.toBe(paymentA.id);
    await expectPayment(await b.getPayment(paymentB.id), 200);
  });
});
