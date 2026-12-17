import path from 'node:path';
import { Verifier } from '@pact-foundation/pact';
import { test, tc } from './support/fixtures';
import { newApiKey, paymentBody } from './support/data';

// Provider verification: replay every interaction in the Checkout service's contract (written by
// consumer/checkout.pact.ts, which runs first) against the real API, and check each response
// satisfies what Checkout expects.
const PACT_FILE = path.join(__dirname, '..', 'pacts', 'Checkout-PaymentsAPI.json');

test("TC-37 The API honours the Checkout service's contract", tc('TC-37'), async ({ baseURL }) => {
  // The contract holds an example key; swap in a fresh one, so this run is its own merchant.
  const apiKey = newApiKey();

  const verifier = new Verifier({
    provider: 'PaymentsAPI',
    providerBaseUrl: baseURL!,
    pactUrls: [PACT_FILE],
    logLevel: 'warn',
    requestFilter: (req: { headers: Record<string, unknown> }, _res: unknown, next: () => void) => {
      req.headers.authorization = `Bearer ${apiKey}`;
      next();
    },
    stateHandlers: {
      // Creates the payment and hands its id to the contract (fromProviderState '${paymentId}').
      'a captured payment of 2000 EUR exists': async () => {
        const res = await fetch(`${baseURL}/v1/payments`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(paymentBody({ amount: 2000, currency: 'eur' })),
        });
        if (res.status !== 201) throw new Error(`Setting up the payment failed: ${res.status} ${await res.text()}`);
        return { paymentId: ((await res.json()) as { id: string }).id };
      },
    },
  });
  await verifier.verifyProvider().catch((e: Error) => {
    throw new Error(readableFailures(e));
  });
});

// Pact reports a failure as one long JSON string; keep just its human-readable "Failures" list.
function readableFailures(e: Error): string {
  try {
    const output: string[] = JSON.parse(e.message.replace(/^Error: /, '')).output;
    const text = output.join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    return 'The API breaks the Checkout contract.\n' + text.slice(text.indexOf('Failures:'));
  } catch {
    return e.message;
  }
}
