// The API as a merchant's checkout uses it, for the k6 load tests. Every request is named
// (tags.name) so thresholds and reports show each endpoint separately.

import http, { RefinedResponse, ResponseType } from 'k6/http';
import { check } from 'k6';

export const BASE_URL = __ENV.BASE_URL || 'http://localhost:4185';

// A 402 for a declined card is the right answer, not a failed request.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 402));

export const VISA = '4242424242424242';
export const DECLINED = '4000000000000002';

export interface Payment {
  id: string;
  amount: number;
  amount_captured: number;
  amount_refunded: number;
  status: 'requires_capture' | 'succeeded' | 'canceled' | 'refunded';
}

type Res = RefinedResponse<ResponseType | undefined>;

/** One merchant per k6 virtual user, so their payments can be checked after the run. */
export const merchantKey = (run: string, vu: number) => `sk_test_perf${run}v${vu}`;

function card(number = VISA) {
  const year = new Date().getFullYear() + 2;
  return { number, exp_month: 12, exp_year: year, cvc: '123' };
}

function headers(key: string, extra: Record<string, string> = {}) {
  return { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra };
}

export function json<T>(res: Res): T | null {
  try { return res.json() as T; } catch { return null; }
}

/** Random whole amount in cents, from €1.00 to €500.00. */
export const randomAmount = () => 100 + Math.floor(Math.random() * 49_900);

export function charge(key: string, amount: number, opts: { capture?: boolean; number?: string; idempotencyKey?: string } = {}) {
  const body = JSON.stringify({ amount, currency: 'eur', card: card(opts.number), ...(opts.capture === false ? { capture: false } : {}) });
  const extra: Record<string, string> = opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {};
  return http.post(`${BASE_URL}/v1/payments`, body, { headers: headers(key, extra), tags: { name: 'charge' } });
}

/** The same charge sent twice at once with one Idempotency-Key: a client retrying after a timeout. */
export function chargeTwiceAtOnce(key: string, amount: number, idempotencyKey: string) {
  const body = JSON.stringify({ amount, currency: 'eur', card: card() });
  const req = {
    method: 'POST', url: `${BASE_URL}/v1/payments`, body,
    params: { headers: headers(key, { 'Idempotency-Key': idempotencyKey }), tags: { name: 'charge' } },
  };
  return http.batch([req, req]);
}

export function capture(key: string, id: string) {
  return http.post(`${BASE_URL}/v1/payments/${id}/capture`, '{}', { headers: headers(key), tags: { name: 'capture' } });
}

export function refund(key: string, id: string, amount: number) {
  return http.post(`${BASE_URL}/v1/payments/${id}/refunds`, JSON.stringify({ amount }), { headers: headers(key), tags: { name: 'refund' } });
}

export function getPayment(key: string, id: string) {
  return http.get(`${BASE_URL}/v1/payments/${id}`, { headers: headers(key), tags: { name: 'get' } });
}

export function listPayments(key: string, limit: number, startingAfter?: string) {
  const after = startingAfter ? `&starting_after=${startingAfter}` : '';
  return http.get(`${BASE_URL}/v1/payments?limit=${limit}${after}`, { headers: headers(key), tags: { name: 'list' } });
}

/** Every payment of one merchant, page by page. */
export function allPayments(key: string): Payment[] {
  const out: Payment[] = [];
  let after: string | undefined;
  for (;;) {
    const page = json<{ data: Payment[]; has_more: boolean }>(listPayments(key, 100, after));
    if (!page) break;
    out.push(...page.data);
    if (!page.has_more || page.data.length === 0) break;
    after = page.data[page.data.length - 1].id;
  }
  return out;
}

/** Checks on the API's answers. A failed one means a wrong response, not a slow one. */
export function apiCheck(res: Res, checks: Record<string, (r: Res) => boolean>) {
  return check(res, checks, { kind: 'api' });
}

/** Records a failed check when there is no response to check, such as a missing payment id. */
export function apiFail(name: string) {
  check(null, { [name]: () => false }, { kind: 'api' });
}

/** What must hold for every payment, however busy the API is. Returns the rules it breaks. */
export function moneyProblems(p: Payment): string[] {
  const problems: string[] = [];
  if (p.amount_refunded < 0 || p.amount_refunded > p.amount_captured) problems.push('refunded more than captured');
  if (p.amount_captured < 0 || p.amount_captured > p.amount) problems.push('captured more than authorised');
  if (p.status === 'requires_capture' && p.amount_captured !== 0) problems.push('captured while still authorised');
  if (p.status === 'refunded' && p.amount_refunded !== p.amount_captured) problems.push('marked refunded but not in full');
  if (p.status === 'succeeded' && p.amount_refunded >= p.amount_captured) problems.push('fully refunded but marked succeeded');
  return problems;
}
