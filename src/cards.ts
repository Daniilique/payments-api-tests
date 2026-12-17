// Card checks a real gateway does before it asks the bank: the Luhn checksum, the brand from the
// number, and a few sandbox test numbers that always decline.

export type Brand = 'visa' | 'mastercard' | 'amex' | 'unknown';

// Luhn: from the right, double every second digit (subtract 9 if over 9); the sum must end in 0.
// It catches every single-digit typo and most swapped neighbours.
export function luhnValid(number: string): boolean {
  let sum = 0;
  for (let i = 0; i < number.length; i++) {
    let d = Number(number[number.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export function cardBrand(number: string): Brand {
  if (/^4/.test(number)) return 'visa';
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(number)) return 'mastercard';
  if (/^3[47]/.test(number)) return 'amex';
  return 'unknown';
}

// Sandbox numbers with a fixed outcome. Any other valid number is approved.
export const DECLINING_CARDS: Record<string, 'card_declined' | 'insufficient_funds'> = {
  '4000000000000002': 'card_declined',
  '4000000000009995': 'insufficient_funds',
};
