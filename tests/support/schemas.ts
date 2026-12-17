import { z } from 'zod';
import { APIResponse, expect } from '@playwright/test';

// The response contract. Objects are strict: an extra field (say, the full card number) fails
// the test as surely as a missing one.

export const Payment = z.strictObject({
  id: z.string().regex(/^pay_[A-Za-z0-9]{16}$/),
  object: z.literal('payment'),
  amount: z.number().int().positive(),
  amount_captured: z.number().int().nonnegative(),
  amount_refunded: z.number().int().nonnegative(),
  currency: z.enum(['eur', 'usd', 'gbp', 'jpy']),
  status: z.enum(['requires_capture', 'succeeded', 'canceled', 'refunded']),
  description: z.string().nullable(),
  card: z.strictObject({
    brand: z.enum(['visa', 'mastercard', 'amex', 'unknown']),
    last4: z.string().regex(/^\d{4}$/),
    exp_month: z.number().int().min(1).max(12),
    exp_year: z.number().int(),
  }),
  created: z.iso.datetime(),
});
export type Payment = z.infer<typeof Payment>;

export const Refund = z.strictObject({
  id: z.string().regex(/^re_[A-Za-z0-9]{16}$/),
  object: z.literal('refund'),
  payment: z.string(),
  amount: z.number().int().positive(),
  created: z.iso.datetime(),
});
export type Refund = z.infer<typeof Refund>;

export const PaymentList = z.strictObject({ object: z.literal('list'), data: z.array(Payment), has_more: z.boolean() });

export const ApiErrorBody = z.strictObject({
  error: z.strictObject({
    type: z.enum(['invalid_request_error', 'authentication_error', 'card_error', 'idempotency_error', 'api_error']),
    code: z.string(),
    message: z.string().min(1),
    param: z.string().optional(),
  }),
});

async function parsed<T>(res: APIResponse, schema: z.ZodType<T>, status: number): Promise<T> {
  const body = await res.json();
  expect(res.status(), `HTTP status; body: ${JSON.stringify(body)}`).toBe(status);
  const result = schema.safeParse(body);
  expect(result.success, `response does not match the contract: ${result.error?.message}`).toBe(true);
  return result.data as T;
}

export const expectPayment = (res: APIResponse, status = 201) => parsed(res, Payment, status);
export const expectRefund = (res: APIResponse) => parsed(res, Refund, 201);
export const expectList = (res: APIResponse) => parsed(res, PaymentList, 200);

/** Asserts an error response: its status, code and (when given) the field it names. */
export async function expectError(res: APIResponse, status: number, code: string, param?: string) {
  const { error } = await parsed(res, ApiErrorBody, status);
  expect(error.code).toBe(code);
  if (param !== undefined) expect(error.param).toBe(param);
  return error;
}
