import { randomBytes, randomUUID } from 'node:crypto';

// Sandbox card numbers. Any number that passes the Luhn check is approved, except the two
// declining ones.
export const CARDS = {
  visa: '4242424242424242',
  mastercard: '5555555555554444',
  amex: '378282246310005',
  declined: '4000000000000002',
  insufficientFunds: '4000000000009995',
  luhnFail: '4242424242424241',
};

export const newApiKey = () => `sk_test_${randomBytes(12).toString('hex')}`;
export const newIdempotencyKey = () => randomUUID();

/** A month offset from now, as {exp_month, exp_year}: 0 is this month, -1 last month. */
export function expiry(monthsFromNow: number) {
  const now = new Date();
  const total = now.getFullYear() * 12 + now.getMonth() + monthsFromNow;
  return { exp_month: (total % 12) + 1, exp_year: Math.floor(total / 12) };
}

export function card(overrides: Record<string, unknown> = {}) {
  return { number: CARDS.visa, ...expiry(24), cvc: '123', ...overrides };
}

/** A valid payment body: €20.00 on a Visa test card. Override any field. */
export function paymentBody(overrides: Record<string, unknown> = {}) {
  return { amount: 2000, currency: 'eur', card: card(), ...overrides };
}
