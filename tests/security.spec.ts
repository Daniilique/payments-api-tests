import { test, expect, tc } from './support/fixtures';
import { card, CARDS, paymentBody } from './support/data';
import { expectError, expectList, expectPayment } from './support/schemas';

test.describe('Security', () => {
  test('TC-08 A payment shows only the card brand and last four digits', tc('TC-08'), async ({ api }) => {
    const created = await api.createPayment(paymentBody({ card: card({ number: CARDS.visa, cvc: '123' }) }));
    const payment = await expectPayment(created);
    expect(Object.keys(payment.card).sort()).toEqual(['brand', 'exp_month', 'exp_year', 'last4']);
    expect(payment.card).toMatchObject({ brand: 'visa', last4: '4242' });

    const bodies = [await created.text(), await (await api.getPayment(payment.id)).text(), await (await api.listPayments()).text()];
    for (const body of bodies) {
      expect(body).not.toContain(CARDS.visa);
      expect(body).not.toContain('"cvc"');
    }
  });

  test("TC-35 A merchant cannot see or change another merchant's payments", tc('TC-35'), async ({ newMerchant }) => {
    const a = newMerchant(), b = newMerchant();
    const captured = await a.payment();
    const authorised = await a.authorised();

    await test.step("As B: every request about A's payments gets 404", async () => {
      for (const res of [
        await b.getPayment(captured.id),
        await b.refund(captured.id),
        await b.capture(authorised.id),
        await b.cancel(authorised.id),
      ]) {
        await expectError(res, 404, 'resource_missing');
      }
      expect((await expectList(await b.listPayments())).data).toEqual([]);
    });

    await test.step("A's payments are unchanged", async () => {
      expect(await expectPayment(await a.getPayment(captured.id), 200)).toEqual(captured);
      expect(await expectPayment(await a.getPayment(authorised.id), 200)).toEqual(authorised);
    });
  });

  test('TC-36 Unknown payments and URLs return 404; wrong methods 405', tc('TC-36'), async ({ request, api }) => {
    await expectError(await api.getPayment('pay_doesnotexist'), 404, 'resource_missing');
    const headers = { Authorization: `Bearer ${api.apiKey}` };
    await expectError(await request.get('/v1/charges', { headers }), 404, 'resource_missing');
    await expectError(await request.delete('/v1/payments', { headers }), 405, 'method_not_allowed');
  });
});
