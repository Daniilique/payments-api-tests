import { test, expect, tc } from './support/fixtures';
import { expectError, expectPayment, expectRefund } from './support/schemas';

test.describe('Refunds', () => {
  test('TC-25 A full refund marks the payment refunded', tc('TC-25'), async ({ api }) => {
    const { id } = await api.payment({ amount: 2000 });
    const refund = await expectRefund(await api.refund(id));
    expect(refund).toMatchObject({ amount: 2000, payment: id });
    expect(await expectPayment(await api.getPayment(id), 200)).toMatchObject({ amount_refunded: 2000, status: 'refunded' });
    await expectError(await api.refund(id), 409, 'payment_already_refunded');
  });

  test('TC-26 Partial refunds add up; refunding more than remains is rejected', tc('TC-26'), async ({ api }) => {
    const { id } = await api.payment({ amount: 2000 });
    await test.step('Refund 500, then 700', async () => {
      await expectRefund(await api.refund(id, { amount: 500 }));
      await expectRefund(await api.refund(id, { amount: 700 }));
      expect(await expectPayment(await api.getPayment(id), 200)).toMatchObject({ amount_refunded: 1200, status: 'succeeded' });
    });
    await test.step('Refund 801: more than the 800 left', async () => {
      await expectError(await api.refund(id, { amount: 801 }), 400, 'amount_too_large', 'amount');
      expect((await expectPayment(await api.getPayment(id), 200)).amount_refunded).toBe(1200);
    });
    await test.step('Refund 800: the rest', async () => {
      await expectRefund(await api.refund(id, { amount: 800 }));
      expect(await expectPayment(await api.getPayment(id), 200)).toMatchObject({ amount_refunded: 2000, status: 'refunded' });
    });
  });

  test('TC-27 An uncaptured payment cannot be refunded', tc('TC-27'), async ({ api }) => {
    const { id } = await api.authorised();
    await expectError(await api.refund(id), 409, 'payment_not_captured');
    expect((await expectPayment(await api.getPayment(id), 200)).amount_refunded).toBe(0);
  });

  test('TC-28 Refunds sent at the same time cannot refund more than was captured', tc('TC-28'), async ({ api }) => {
    // Seeded bug: refund() checks the remaining amount, waits for the bank, and only then records
    // the refund, so concurrent refunds all pass the check. Fix in src/app.ts: record the amount
    // before the bank call.
    test.fail(true, 'Seeded bug: concurrent refunds can exceed the captured amount');
    const { id } = await api.payment({ amount: 10_000 });

    const responses = await Promise.all(Array.from({ length: 5 }, () => api.refund(id, { amount: 3000 })));
    const succeeded = responses.filter((r) => r.status() === 201);
    for (const r of responses.filter((r) => r.status() !== 201)) await expectError(r, 400, 'amount_too_large');

    const payment = await expectPayment(await api.getPayment(id), 200);
    expect(succeeded.length).toBeLessThanOrEqual(3);
    expect(payment.amount_refunded).toBe(succeeded.length * 3000);
    expect(payment.amount_refunded).toBeLessThanOrEqual(payment.amount_captured);
  });
});
