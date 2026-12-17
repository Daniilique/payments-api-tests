import path from 'node:path';
import { rmSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { MatchersV3, PactV4 } from '@pact-foundation/pact';
import { CardDeclinedError, CheckoutClient, Order } from './checkout-client';

const { fromProviderState, integer, like, regex } = MatchersV3;

/*
 * Consumer contract tests. Each test runs the real CheckoutClient against a Pact mock of the
 * Payments API and records the request and the response Checkout relies on. The recording is
 * pacts/Checkout-PaymentsAPI.json; tests/contract.spec.ts (TC-37) replays it against the real API.
 *
 * Responses list only the fields Checkout reads, with matchers instead of fixed values, so the
 * Payments team stays free to add fields or change ids without breaking the contract.
 */

export const PACT_DIR = path.join(__dirname, '..', 'pacts');
rmSync(path.join(PACT_DIR, 'Checkout-PaymentsAPI.json'), { force: true }); // record afresh each run

const pact = new PactV4({ consumer: 'Checkout', provider: 'PaymentsAPI', dir: PACT_DIR, logLevel: 'warn' });

const API_KEY = 'sk_test_checkoutshop1';
const authorization = regex(/^Bearer sk_test_[A-Za-z0-9]{8,64}$/, `Bearer ${API_KEY}`);
const PAYMENT_ID = 'pay_Lt5GSxit9rc9hdca';
const paymentId = regex(/^pay_[A-Za-z0-9]{16}$/, PAYMENT_ID);

const order = (overrides: Partial<Order> = {}): Order => ({
  id: '1001',
  totalCents: 2000,
  currency: 'eur',
  card: { number: '4242424242424242', expMonth: 12, expYear: 2099, cvc: '123' },
  ...overrides,
});

const chargeRequest = (cardNumber: string) => ({
  amount: integer(2000),
  currency: 'eur',
  card: { number: cardNumber, exp_month: integer(12), exp_year: integer(2099), cvc: '123' },
  description: like('Order 1001'),
});

test.describe.configure({ mode: 'serial' }); // one writer for the pact file

test('Checkout charges an order', async () => {
  await pact
    .addInteraction()
    .uponReceiving('a charge for an order')
    .withRequest('POST', '/v1/payments', (req) => req
      .headers({ Authorization: authorization, 'Idempotency-Key': regex(/^order-.+$/, 'order-1001') })
      .jsonBody(chargeRequest('4242424242424242')))
    .willRespondWith(201, (res) => res.jsonBody({
      id: paymentId,
      status: 'succeeded',
      amount: integer(2000),
      currency: 'eur',
      card: { last4: regex(/^\d{4}$/, '4242') },
    }))
    .executeTest(async (mock) => {
      const payment = await new CheckoutClient(mock.url, API_KEY).chargeOrder(order());
      expect(payment).toEqual({ paymentId: PAYMENT_ID, status: 'succeeded', amount: 2000, currency: 'eur', cardLast4: '4242' });
    });
});

test('Checkout reports a declined card', async () => {
  await pact
    .addInteraction()
    .uponReceiving('a charge with a card that is declined')
    .withRequest('POST', '/v1/payments', (req) => req
      .headers({ Authorization: authorization, 'Idempotency-Key': regex(/^order-.+$/, 'order-1002') })
      .jsonBody(chargeRequest('4000000000000002')))
    .willRespondWith(402, (res) => res.jsonBody({ error: { type: 'card_error', code: 'card_declined' } }))
    .executeTest(async (mock) => {
      const declined = order({ id: '1002', card: { ...order().card, number: '4000000000000002' } });
      const error = await new CheckoutClient(mock.url, API_KEY).chargeOrder(declined).catch((e) => e);
      expect(error).toBeInstanceOf(CardDeclinedError);
      expect(error.code).toBe('card_declined');
    });
});

test('Checkout looks up a payment', async () => {
  await pact
    .addInteraction()
    .given('a captured payment of 2000 EUR exists')
    .uponReceiving('a request for that payment')
    .withRequest('GET', fromProviderState('/v1/payments/${paymentId}', `/v1/payments/${PAYMENT_ID}`), (req) => req
      .headers({ Authorization: authorization }))
    .willRespondWith(200, (res) => res.jsonBody({
      id: paymentId,
      status: regex(/^(succeeded|requires_capture|canceled|refunded)$/, 'succeeded'),
      amount: integer(2000),
      currency: 'eur',
      card: { last4: regex(/^\d{4}$/, '4242') },
    }))
    .executeTest(async (mock) => {
      const payment = await new CheckoutClient(mock.url, API_KEY).paymentStatus(PAYMENT_ID);
      expect(payment).toMatchObject({ paymentId: PAYMENT_ID, status: 'succeeded', amount: 2000 });
    });
});

test('Checkout gets null for a payment the API does not know', async () => {
  await pact
    .addInteraction()
    .uponReceiving('a request for a payment that does not exist')
    .withRequest('GET', '/v1/payments/pay_doesnotexist0000', (req) => req.headers({ Authorization: authorization }))
    .willRespondWith(404, (res) => res.jsonBody({ error: { code: 'resource_missing' } }))
    .executeTest(async (mock) => {
      expect(await new CheckoutClient(mock.url, API_KEY).paymentStatus('pay_doesnotexist0000')).toBeNull();
    });
});

test('Checkout refunds part of an order', async () => {
  await pact
    .addInteraction()
    .given('a captured payment of 2000 EUR exists')
    .uponReceiving('a partial refund of that payment')
    .withRequest('POST', fromProviderState('/v1/payments/${paymentId}/refunds', `/v1/payments/${PAYMENT_ID}/refunds`), (req) => req
      .headers({ Authorization: authorization })
      .jsonBody({ amount: integer(500) }))
    .willRespondWith(201, (res) => res.jsonBody({ id: regex(/^re_[A-Za-z0-9]{16}$/, 're_9cGq2Lx0aZb7Ke1M'), amount: integer(500) }))
    .executeTest(async (mock) => {
      const refund = await new CheckoutClient(mock.url, API_KEY).refundOrder(PAYMENT_ID, 500);
      expect(refund).toEqual({ refundId: 're_9cGq2Lx0aZb7Ke1M', amount: 500 });
    });
});
