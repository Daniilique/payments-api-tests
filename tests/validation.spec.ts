import { test, expect, tc } from './support/fixtures';
import { card, paymentBody } from './support/data';
import { expectError, expectList, expectPayment } from './support/schemas';

test.describe('Request validation', () => {
  test('TC-09 Amount boundaries: minimum and maximum accepted, one beyond rejected', tc('TC-09'), async ({ api }) => {
    await test.step('50 and 99 999 999 are accepted', async () => {
      expect((await api.payment({ amount: 50 })).amount).toBe(50);
      expect((await api.payment({ amount: 99_999_999 })).amount).toBe(99_999_999);
    });
    await test.step('49 and 100 000 000 are rejected', async () => {
      await expectError(await api.createPayment(paymentBody({ amount: 49 })), 400, 'amount_too_small', 'amount');
      await expectError(await api.createPayment(paymentBody({ amount: 100_000_000 })), 400, 'amount_too_large', 'amount');
    });
  });

  test('TC-10 Minimum amount depends on the currency', tc('TC-10'), async ({ api }) => {
    await test.step('GBP: 29 rejected, 30 accepted', async () => {
      await expectError(await api.createPayment(paymentBody({ currency: 'gbp', amount: 29 })), 400, 'amount_too_small', 'amount');
      await api.payment({ currency: 'gbp', amount: 30 });
    });
    await test.step('JPY: 49 rejected, 50 accepted as 50 yen', async () => {
      await expectError(await api.createPayment(paymentBody({ currency: 'jpy', amount: 49 })), 400, 'amount_too_small', 'amount');
      expect(await api.payment({ currency: 'jpy', amount: 50 })).toMatchObject({ currency: 'jpy', amount: 50 });
    });
  });

  test('TC-11 Amount must be a whole number of minor units', tc('TC-11'), async ({ api }) => {
    for (const amount of [10.5, '2000']) {
      await expectError(await api.createPayment(paymentBody({ amount })), 400, 'parameter_invalid', 'amount');
    }
    for (const amount of [-100, 0]) {
      await expectError(await api.createPayment(paymentBody({ amount })), 400, 'amount_too_small', 'amount');
    }
    await expectError(await api.createPayment(paymentBody({ amount: undefined })), 400, 'parameter_missing', 'amount');
    expect((await expectList(await api.listPayments())).data).toEqual([]);
  });

  test('TC-12 Unsupported currency is rejected', tc('TC-12'), async ({ api }) => {
    for (const currency of ['chf', '', 978]) {
      await expectError(await api.createPayment(paymentBody({ currency })), 400, 'currency_not_supported', 'currency');
    }
    await expectError(await api.createPayment(paymentBody({ currency: undefined })), 400, 'parameter_missing', 'currency');
  });

  test('TC-13 A missing or malformed field is named in the error', tc('TC-13'), async ({ api }) => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{ card: undefined }, 'parameter_missing', 'card'],
      [{ card: card({ exp_month: 13 }) }, 'invalid_expiry_month', 'card.exp_month'],
      [{ card: card({ exp_month: 0 }) }, 'invalid_expiry_month', 'card.exp_month'],
      [{ card: card({ cvc: '12a' }) }, 'invalid_cvc', 'card.cvc'],
      [{ card: card({ cvc: '12' }) }, 'invalid_cvc', 'card.cvc'],
      [{ capture: 'yes' }, 'parameter_invalid', 'capture'],
    ];
    for (const [overrides, code, param] of cases) {
      await test.step(`${param}: ${code}`, async () => {
        await expectError(await api.createPayment(paymentBody(overrides)), 400, code, param);
      });
    }
  });

  test('TC-14 A body that is not valid JSON is rejected', tc('TC-14'), async ({ request, api }) => {
    const headers = { Authorization: `Bearer ${api.apiKey}`, 'Content-Type': 'application/json' };
    for (const data of ['{"amount": 2000,', '[1, 2]']) {
      await expectError(await request.post('/v1/payments', { headers, data }), 400, 'invalid_json');
    }
    await test.step('The server keeps working', async () => {
      await expectPayment(await api.createPayment(paymentBody()));
    });
  });
});
