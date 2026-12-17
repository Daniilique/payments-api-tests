import { APIRequestContext } from '@playwright/test';
import { paymentBody } from './data';
import { expectPayment, Payment } from './schemas';

type Options = { idempotencyKey?: string };

/**
 * The API as one merchant sees it: every call carries that merchant's key. Methods return the
 * raw response, so a test can check the status and errors itself; `payment()` and `authorised()`
 * are shortcuts for setting up a payment that must succeed.
 */
export class PaymentsApi {
  constructor(private readonly request: APIRequestContext, readonly apiKey: string) {}

  private headers(opts: Options = {}) {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
    };
  }

  createPayment(body: unknown, opts: Options = {}) {
    return this.request.post('/v1/payments', { headers: this.headers(opts), data: body });
  }

  getPayment(id: string) {
    return this.request.get(`/v1/payments/${id}`, { headers: this.headers() });
  }

  listPayments(params: Record<string, string | number> = {}) {
    return this.request.get('/v1/payments', { headers: this.headers(), params });
  }

  capture(id: string, body: unknown = {}, opts: Options = {}) {
    return this.request.post(`/v1/payments/${id}/capture`, { headers: this.headers(opts), data: body });
  }

  cancel(id: string) {
    return this.request.post(`/v1/payments/${id}/cancel`, { headers: this.headers() });
  }

  refund(id: string, body: unknown = {}, opts: Options = {}) {
    return this.request.post(`/v1/payments/${id}/refunds`, { headers: this.headers(opts), data: body });
  }

  /** Creates a captured payment (€20.00 unless overridden) and returns it. */
  async payment(overrides: Record<string, unknown> = {}): Promise<Payment> {
    return expectPayment(await this.createPayment(paymentBody(overrides)));
  }

  /** Creates an authorised, not yet captured, payment and returns it. */
  authorised(overrides: Record<string, unknown> = {}): Promise<Payment> {
    return this.payment({ capture: false, ...overrides });
  }
}
