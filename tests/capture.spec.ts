import { test, expect, tc } from './support/fixtures';
import { expectError, expectPayment, expectRefund } from './support/schemas';

test.describe('Capture and cancel', () => {
  test('TC-20 Capture the full authorised amount', tc('TC-20'), async ({ api }) => {
    const { id } = await api.authorised({ amount: 5000 });
    const captured = await expectPayment(await api.capture(id), 200);
    expect(captured).toMatchObject({ status: 'succeeded', amount_captured: 5000 });
    expect(await expectPayment(await api.getPayment(id), 200)).toEqual(captured);
  });

  test('TC-21 Partial capture takes less than was authorised', tc('TC-21'), async ({ api }) => {
    const { id } = await api.authorised({ amount: 5000 });
    const captured = await expectPayment(await api.capture(id, { amount: 3000 }), 200);
    expect(captured).toMatchObject({ status: 'succeeded', amount: 5000, amount_captured: 3000 });
    await test.step('A full refund returns what was captured', async () => {
      expect((await expectRefund(await api.refund(id))).amount).toBe(3000);
    });
  });

  test('TC-22 Capturing more than was authorised is rejected', tc('TC-22'), async ({ api }) => {
    const { id } = await api.authorised({ amount: 5000 });
    await expectError(await api.capture(id, { amount: 5001 }), 400, 'amount_too_large', 'amount');
    await expectError(await api.capture(id, { amount: 0 }), 400, 'parameter_invalid', 'amount');
    expect(await expectPayment(await api.getPayment(id), 200)).toMatchObject({ status: 'requires_capture', amount_captured: 0 });
  });

  test('TC-23 A payment cannot be captured twice', tc('TC-23'), async ({ api }) => {
    await test.step('One after the other', async () => {
      const { id } = await api.authorised();
      await expectPayment(await api.capture(id), 200);
      await expectError(await api.capture(id), 409, 'payment_already_captured');
    });
    await test.step('Both at the same moment', async () => {
      const { id } = await api.authorised();
      const statuses = (await Promise.all([api.capture(id), api.capture(id)])).map((r) => r.status()).sort();
      expect(statuses).toEqual([200, 409]);
    });
  });

  test('TC-24 Cancel an uncaptured payment; a cancelled one cannot be captured', tc('TC-24'), async ({ api }) => {
    const { id } = await api.authorised();
    expect((await expectPayment(await api.cancel(id), 200)).status).toBe('canceled');
    await expectError(await api.capture(id), 409, 'payment_canceled');
    await expectError(await api.refund(id), 409, 'payment_canceled');

    const captured = await api.payment();
    await expectError(await api.cancel(captured.id), 409, 'payment_not_cancelable');
  });
});
