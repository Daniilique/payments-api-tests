// Amounts are always whole numbers of the currency's smallest unit (cents, pence, yen), never
// floats: 0.1 + 0.2 !== 0.3, and money must add up exactly.

export type Currency = 'eur' | 'usd' | 'gbp' | 'jpy';

export const CURRENCIES: Record<Currency, { decimals: number; minAmount: number }> = {
  eur: { decimals: 2, minAmount: 50 }, // €0.50
  usd: { decimals: 2, minAmount: 50 }, // $0.50
  gbp: { decimals: 2, minAmount: 30 }, // £0.30
  jpy: { decimals: 0, minAmount: 50 }, // ¥50: yen has no minor unit, so 50 means 50 yen
};

export const MAX_AMOUNT = 99_999_999;

export function isCurrency(value: string): value is Currency {
  return Object.prototype.hasOwnProperty.call(CURRENCIES, value);
}
