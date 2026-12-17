/*
 * The Checkout service's client for the Payments API: the CONSUMER in the Pact contract.
 *
 * Think of it as another team's code. It uses only the parts of the API it needs (the payment
 * id, status, amount, currency and the card's last four digits), and its contract tests in
 * checkout.pact.ts record exactly that, so the Payments team learns what it must not break.
 */

export interface Order {
  id: string;
  totalCents: number;
  currency: string;
  card: { number: string; expMonth: number; expYear: number; cvc: string };
}

export interface OrderPayment { paymentId: string; status: string; amount: number; currency: string; cardLast4: string }

export class CardDeclinedError extends Error {
  constructor(readonly code: string) { super(`Card declined: ${code}`); }
}

export class PaymentsApiError extends Error {
  constructor(readonly status: number, readonly code: string) { super(`Payments API error ${status}: ${code}`); }
}

type ApiPayment = { id: string; status: string; amount: number; currency: string; card: { last4: string } };

export class CheckoutClient {
  constructor(private readonly baseUrl: string, private readonly apiKey: string) {}

  private async call(method: string, path: string, body?: unknown, idempotencyKey?: string) {
    const res = await fetch(this.baseUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as any };
  }

  private static toOrderPayment(p: ApiPayment): OrderPayment {
    return { paymentId: p.id, status: p.status, amount: p.amount, currency: p.currency, cardLast4: p.card.last4 };
  }

  /** Charges an order. The order id is the idempotency key, so a retried checkout never charges twice. */
  async chargeOrder(order: Order): Promise<OrderPayment> {
    const { status, json } = await this.call('POST', '/v1/payments', {
      amount: order.totalCents,
      currency: order.currency,
      card: { number: order.card.number, exp_month: order.card.expMonth, exp_year: order.card.expYear, cvc: order.card.cvc },
      description: `Order ${order.id}`,
    }, `order-${order.id}`);
    if (status === 201) return CheckoutClient.toOrderPayment(json);
    if (status === 402) throw new CardDeclinedError(json.error.code);
    throw new PaymentsApiError(status, json.error?.code);
  }

  /** The payment's current state, or null if the API doesn't know it. */
  async paymentStatus(paymentId: string): Promise<OrderPayment | null> {
    const { status, json } = await this.call('GET', `/v1/payments/${paymentId}`);
    if (status === 200) return CheckoutClient.toOrderPayment(json);
    if (status === 404) return null;
    throw new PaymentsApiError(status, json.error?.code);
  }

  async refundOrder(paymentId: string, amountCents: number): Promise<{ refundId: string; amount: number }> {
    const { status, json } = await this.call('POST', `/v1/payments/${paymentId}/refunds`, { amount: amountCents });
    if (status === 201) return { refundId: json.id, amount: json.amount };
    throw new PaymentsApiError(status, json.error?.code);
  }
}
