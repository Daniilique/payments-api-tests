import { createServer, IncomingMessage, Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { CURRENCIES, Currency, isCurrency, MAX_AMOUNT } from './money';
import { Brand, cardBrand, DECLINING_CARDS, luhnValid } from './cards';

/*
 * A small card-payments API in the style of Stripe, kept in memory.
 *
 * Every API key is its own merchant account with its own payments, so tests that each use a
 * fresh key never see one another's data and can run in parallel.
 *
 * Two bugs are SEEDED on purpose, marked "SEEDED BUG", so the test suite has real defects to
 * catch. Each has a test marked test.fail() and the fix written next to it.
 */

type Status = 'requires_capture' | 'succeeded' | 'canceled' | 'refunded';

export interface Payment {
  id: string;
  object: 'payment';
  amount: number;
  amount_captured: number;
  amount_refunded: number;
  currency: Currency;
  status: Status;
  description: string | null;
  card: { brand: Brand; last4: string; exp_month: number; exp_year: number };
  created: string;
}

interface Account { payments: Map<string, Payment>; order: string[] }
type Result = [status: number, body: unknown];
type Body = Record<string, unknown>;

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly type: 'invalid_request_error' | 'authentication_error' | 'card_error' | 'idempotency_error' | 'api_error',
    readonly code: string,
    message: string,
    readonly param?: string,
  ) { super(message); }
}

const invalid = (code: string, message: string, param?: string) => new ApiError(400, 'invalid_request_error', code, message, param);
const notFound = (what = 'payment') => new ApiError(404, 'invalid_request_error', 'resource_missing', `No such ${what}`);

// The "bank": every authorisation, capture and refund waits on it, as a real gateway waits on
// the card network.
const BANK_DELAY_MS = 25;
const bank = () => new Promise((resolve) => setTimeout(resolve, BANK_DELAY_MS));

const newId = (prefix: string) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return prefix + Array.from(randomBytes(16), (b) => chars[b % chars.length]).join('');
};

const API_KEY = /^sk_test_[A-Za-z0-9]{8,64}$/;

export function createApp(): Server {
  const accounts = new Map<string, Account>();
  const idempotency = new Map<string, { fingerprint: string; result: Promise<Result> }>();

  function authenticate(req: IncomingMessage): { key: string; account: Account } {
    const header = req.headers.authorization;
    if (!header) throw new ApiError(401, 'authentication_error', 'missing_api_key', 'Send your API key as "Authorization: Bearer sk_test_..."');
    const key = /^Bearer (.+)$/.exec(header)?.[1] ?? '';
    if (!API_KEY.test(key)) throw new ApiError(401, 'authentication_error', 'invalid_api_key', 'Invalid API key; only test keys (sk_test_...) work here');
    let account = accounts.get(key);
    if (!account) accounts.set(key, (account = { payments: new Map(), order: [] }));
    return { key, account };
  }

  async function route(method: string, path: string, query: URLSearchParams, account: Account, body: Body): Promise<Result> {
    if (path === '/v1/payments') {
      if (method === 'POST') return [201, await createPayment(account, body)];
      if (method === 'GET') return [200, listPayments(account, query)];
      throw new ApiError(405, 'invalid_request_error', 'method_not_allowed', `${method} is not allowed here`);
    }
    const m = /^\/v1\/payments\/([A-Za-z0-9_]+)(?:\/(capture|cancel|refunds))?$/.exec(path);
    if (!m) throw new ApiError(404, 'invalid_request_error', 'resource_missing', `Unrecognised request URL: ${method} ${path}`);
    const payment = account.payments.get(m[1]);
    if (!payment) throw notFound();
    const action = m[2];
    if (!action && method === 'GET') return [200, payment];
    if (action && method === 'POST') {
      if (action === 'capture') return [200, await capture(payment, body)];
      if (action === 'cancel') return [200, cancel(payment)];
      return [201, await refund(payment, body)];
    }
    throw new ApiError(405, 'invalid_request_error', 'method_not_allowed', `${method} is not allowed here`);
  }

  async function createPayment(account: Account, body: Body): Promise<Payment> {
    const amount = requiredInt(body.amount, 'amount');
    if (body.currency === undefined) throw invalid('parameter_missing', 'currency is required', 'currency');
    if (typeof body.currency !== 'string' || !isCurrency(body.currency.toLowerCase())) {
      throw invalid('currency_not_supported', `Supported currencies: ${Object.keys(CURRENCIES).join(', ')}`, 'currency');
    }
    const currency = body.currency.toLowerCase() as Currency;
    const { minAmount } = CURRENCIES[currency];
    if (amount < minAmount) throw invalid('amount_too_small', `amount must be at least ${minAmount} for ${currency}`, 'amount');
    if (amount > MAX_AMOUNT) throw invalid('amount_too_large', `amount must be at most ${MAX_AMOUNT}`, 'amount');

    const card = body.card;
    if (!card || typeof card !== 'object' || Array.isArray(card)) throw invalid('parameter_missing', 'card is required', 'card');
    const c = card as Body;
    const number = typeof c.number === 'string' ? c.number.replace(/ /g, '') : '';
    if (!/^\d{12,19}$/.test(number) || !luhnValid(number)) throw invalid('invalid_card_number', 'The card number is not a valid card number', 'card.number');
    const expMonth = c.exp_month, expYear = c.exp_year;
    if (typeof expMonth !== 'number' || !Number.isInteger(expMonth) || expMonth < 1 || expMonth > 12) {
      throw invalid('invalid_expiry_month', 'card.exp_month must be a whole number from 1 to 12', 'card.exp_month');
    }
    if (typeof expYear !== 'number' || !Number.isInteger(expYear) || expYear < 2000 || expYear > 2100) {
      throw invalid('invalid_expiry_year', 'card.exp_year must be a four-digit year', 'card.exp_year');
    }
    const brand = cardBrand(number);
    const cvcDigits = brand === 'amex' ? 4 : 3;
    if (typeof c.cvc !== 'string' || !new RegExp(`^\\d{${cvcDigits}}$`).test(c.cvc)) {
      throw invalid('invalid_cvc', `card.cvc must be ${cvcDigits} digits`, 'card.cvc');
    }
    if (body.capture !== undefined && typeof body.capture !== 'boolean') throw invalid('parameter_invalid', 'capture must be true or false', 'capture');
    if (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 500)) {
      throw invalid('parameter_invalid', 'description must be text of at most 500 characters', 'description');
    }

    // A card is valid through the last day of its expiry month.
    const now = new Date();
    if (expYear * 12 + expMonth < now.getFullYear() * 12 + now.getMonth() + 1) {
      throw new ApiError(402, 'card_error', 'expired_card', 'The card has expired');
    }

    await bank();
    const decline = DECLINING_CARDS[number];
    if (decline === 'card_declined') throw new ApiError(402, 'card_error', 'card_declined', 'The card was declined');
    if (decline === 'insufficient_funds') throw new ApiError(402, 'card_error', 'insufficient_funds', 'The card has insufficient funds');

    const captureNow = body.capture !== false;
    const payment: Payment = {
      id: newId('pay_'),
      object: 'payment',
      amount,
      amount_captured: captureNow ? amount : 0,
      amount_refunded: 0,
      currency,
      status: captureNow ? 'succeeded' : 'requires_capture',
      description: (body.description as string | undefined) ?? null,
      // Never keep or return the full number or the CVC: only what a receipt shows.
      card: { brand, last4: number.slice(-4), exp_month: expMonth, exp_year: expYear },
      created: now.toISOString(),
    };
    account.payments.set(payment.id, payment);
    account.order.push(payment.id);
    return payment;
  }

  async function capture(payment: Payment, body: Body): Promise<Payment> {
    if (payment.status === 'canceled') throw new ApiError(409, 'invalid_request_error', 'payment_canceled', 'The payment was cancelled');
    if (payment.status !== 'requires_capture') throw new ApiError(409, 'invalid_request_error', 'payment_already_captured', 'The payment has already been captured');
    const amount = body.amount === undefined ? payment.amount : requiredInt(body.amount, 'amount');
    if (amount < 1) throw invalid('parameter_invalid', 'amount must be at least 1', 'amount');
    if (amount > payment.amount) throw invalid('amount_too_large', `You can capture at most ${payment.amount}`, 'amount');
    // Change state before waiting on the bank, so a second capture sent meanwhile is refused.
    payment.status = 'succeeded';
    payment.amount_captured = amount;
    await bank();
    return payment;
  }

  function cancel(payment: Payment): Payment {
    if (payment.status !== 'requires_capture') throw new ApiError(409, 'invalid_request_error', 'payment_not_cancelable', `A ${payment.status} payment can't be cancelled`);
    payment.status = 'canceled';
    return payment;
  }

  async function refund(payment: Payment, body: Body) {
    if (payment.status === 'requires_capture') throw new ApiError(409, 'invalid_request_error', 'payment_not_captured', 'Capture the payment before refunding it');
    if (payment.status === 'canceled') throw new ApiError(409, 'invalid_request_error', 'payment_canceled', 'The payment was cancelled');
    if (payment.status === 'refunded') throw new ApiError(409, 'invalid_request_error', 'payment_already_refunded', 'The payment has been refunded in full');
    const remaining = payment.amount_captured - payment.amount_refunded;
    const amount = body.amount === undefined ? remaining : requiredInt(body.amount, 'amount');
    if (amount < 1) throw invalid('parameter_invalid', 'amount must be at least 1', 'amount');
    if (amount > remaining) throw invalid('amount_too_large', `You can refund at most ${remaining}`, 'amount');

    // SEEDED BUG (TC-28): check-then-act across an await. Two refunds sent at the same time both
    // pass the "amount > remaining" check above before either one records its amount below, so
    // together they refund more than was captured.
    // Fix: record the amount before waiting on the bank (and undo it if the bank fails):
    //   payment.amount_refunded += amount; await bank();
    await bank();
    payment.amount_refunded += amount;
    if (payment.amount_refunded >= payment.amount_captured) payment.status = 'refunded';
    return { id: newId('re_'), object: 'refund', payment: payment.id, amount, created: new Date().toISOString() };
  }

  function listPayments(account: Account, query: URLSearchParams) {
    const rawLimit = query.get('limit');
    let limit = 10;
    if (rawLimit !== null) {
      if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 100) {
        throw invalid('parameter_invalid', 'limit must be a whole number from 1 to 100', 'limit');
      }
      limit = Number(rawLimit);
    }
    const newestFirst = [...account.order].reverse();
    let start = 0;
    const after = query.get('starting_after');
    if (after !== null) {
      const i = newestFirst.indexOf(after);
      if (i < 0) throw invalid('resource_missing', 'starting_after is not one of your payments', 'starting_after');
      start = i + 1;
    }
    const page = newestFirst.slice(start, start + limit);
    return { object: 'list', data: page.map((id) => account.payments.get(id)), has_more: start + limit < newestFirst.length };
  }

  return createServer(async (req, res) => {
    res.setHeader('Request-Id', newId('req_'));
    const send = ([status, body]: Result) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const asResult = (e: unknown): Result => {
      if (e instanceof ApiError) return [e.status, { error: { type: e.type, code: e.code, message: e.message, ...(e.param ? { param: e.param } : {}) } }];
      console.error(e);
      return [500, { error: { type: 'api_error', code: 'internal_error', message: 'Something went wrong on our side' } }];
    };

    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';
      if (method === 'GET' && url.pathname === '/health') return send([200, { status: 'ok' }]);

      const { key: apiKey, account } = authenticate(req);
      const raw = await readBody(req);
      const body = parseBody(raw);
      // Snapshot the response body, so later changes to a payment don't alter a stored replay.
      const run = () => route(method, url.pathname, url.searchParams, account, body)
        .then(([s, b]): Result => [s, JSON.parse(JSON.stringify(b))], asResult);

      const idemKey = req.headers['idempotency-key'];
      if (method !== 'POST' || typeof idemKey !== 'string') return send(await run());
      if (idemKey.length < 1 || idemKey.length > 255) throw invalid('parameter_invalid', 'Idempotency-Key must be 1 to 255 characters');

      // SEEDED BUG (TC-31): keys are stored by the Idempotency-Key alone, so two merchants who
      // happen to send the same key share one slot, and the second one gets the first one's
      // payment back. Fix: scope the slot to the merchant: const slot = `${apiKey}:${idemKey}`;
      void apiKey;
      const slot = idemKey;
      const fingerprint = `${method} ${url.pathname} ${raw}`;
      const prior = idempotency.get(slot);
      if (prior) {
        if (prior.fingerprint !== fingerprint) {
          throw new ApiError(409, 'idempotency_error', 'idempotency_key_reused', 'This Idempotency-Key was already used with a different request');
        }
        res.setHeader('Idempotent-Replayed', 'true');
        return send(await prior.result);
      }
      // Store the promise, not the result, so a retry that arrives while the first request is
      // still running waits for it instead of charging the card a second time.
      const result = run();
      idempotency.set(slot, { fingerprint, result });
      send(await result);
    } catch (e) {
      send(asResult(e));
    }
  });
}

function requiredInt(value: unknown, param: string): number {
  if (value === undefined) throw invalid('parameter_missing', `${param} is required`, param);
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw invalid('parameter_invalid', `${param} must be a whole number of the currency's smallest unit (e.g. cents)`, param);
  }
  return value;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      data += chunk;
      if (data.length > 100_000) reject(new ApiError(413, 'invalid_request_error', 'body_too_large', 'The request body is too large'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function parseBody(raw: string): Body {
  if (!raw.trim()) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw invalid('invalid_json', 'The request body is not valid JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalid('invalid_json', 'The request body must be a JSON object');
  return parsed as Body;
}
