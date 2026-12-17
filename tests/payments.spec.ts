import { test, expect, tc } from './support/fixtures';
import { paymentBody } from './support/data';
import { expectPayment } from './support/schemas';

test.describe('Creating payments', () => {
  test('TC-04 Create a card payment that is captured at once', tc('TC-04'), async ({ api }) => {
    const payment = await expectPayment(await api.createPayment(paymentBody({ amount: 2000, currency: 'eur' })), 201);
    expect(payment).toMatchObject({ status: 'succeeded', amount: 2000, amount_captured: 2000, amount_refunded: 0, currency: 'eur' });
  });

  test('TC-05 A created payment can be fetched by its id', tc('TC-05'), async ({ api }) => {
    const created = await api.payment();
    const fetched = await expectPayment(await api.getPayment(created.id), 200);
    expect(fetched).toEqual(created);
  });

  test('TC-06 Authorise only: capture false leaves the payment awaiting capture', tc('TC-06'), async ({ api }) => {
    const payment = await expectPayment(await api.createPayment(paymentBody({ amount: 5000, currency: 'usd', capture: false })));
    expect(payment).toMatchObject({ status: 'requires_capture', amount: 5000, amount_captured: 0 });
  });

  test('TC-07 Currency is case-insensitive and returned in lowercase', tc('TC-07'), async ({ api }) => {
    for (const currency of ['EUR', 'Eur', 'eur']) {
      const payment = await api.payment({ currency });
      expect(payment.currency, `sent ${currency}`).toBe('eur');
    }
  });
});
