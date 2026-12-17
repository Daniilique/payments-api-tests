import { test, expect, tc } from './support/fixtures';
import { card, CARDS, expiry, paymentBody } from './support/data';
import { expectError, expectList } from './support/schemas';

test.describe('Card checks', () => {
  test('TC-15 A card number that fails the Luhn check is rejected before charging', tc('TC-15'), async ({ api }) => {
    for (const number of [CARDS.luhnFail, '4242abcd42424242', '42424242424']) {
      await test.step(number, async () => {
        await expectError(await api.createPayment(paymentBody({ card: card({ number }) })), 400, 'invalid_card_number', 'card.number');
      });
    }
    expect((await expectList(await api.listPayments())).data).toEqual([]);
  });

  test('TC-16 A declined card returns 402 and creates no payment', tc('TC-16'), async ({ api }) => {
    const error = await expectError(await api.createPayment(paymentBody({ card: card({ number: CARDS.declined }) })), 402, 'card_declined');
    expect(error.type).toBe('card_error');
    expect((await expectList(await api.listPayments())).data).toEqual([]);
  });

  test('TC-17 A card with insufficient funds returns 402', tc('TC-17'), async ({ api }) => {
    const error = await expectError(await api.createPayment(paymentBody({ card: card({ number: CARDS.insufficientFunds }) })), 402, 'insufficient_funds');
    expect(error.type).toBe('card_error');
  });

  test('TC-18 A card expiring this month works; one that expired last month does not', tc('TC-18'), async ({ api }) => {
    await test.step('Expires this month: accepted', async () => {
      await api.payment({ card: card(expiry(0)) });
    });
    await test.step('Expired last month: declined', async () => {
      await expectError(await api.createPayment(paymentBody({ card: card(expiry(-1)) })), 402, 'expired_card');
    });
  });

  test('TC-19 Card brand comes from the number; Amex needs a 4-digit CVC', tc('TC-19'), async ({ api }) => {
    const mastercard = await api.payment({ card: card({ number: CARDS.mastercard }) });
    expect(mastercard.card).toMatchObject({ brand: 'mastercard', last4: '4444' });
    const amex = await api.payment({ card: card({ number: CARDS.amex, cvc: '1234' }) });
    expect(amex.card).toMatchObject({ brand: 'amex', last4: '0005' });
    await expectError(await api.createPayment(paymentBody({ card: card({ number: CARDS.amex, cvc: '123' }) })), 400, 'invalid_cvc', 'card.cvc');
  });
});
