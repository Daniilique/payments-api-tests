import { test as base, expect } from '@playwright/test';
import { PaymentsApi } from './payments-api';
import { newApiKey } from './data';
import { tc } from './cases';

// Every test gets its own merchant (a fresh API key), so tests never share data and can run in
// parallel without cleaning up.
export const test = base.extend<{ api: PaymentsApi; newMerchant: () => PaymentsApi }>({
  newMerchant: async ({ request }, use) => {
    await use(() => new PaymentsApi(request, newApiKey()));
  },
  api: async ({ newMerchant }, use) => {
    await use(newMerchant());
  },
});

export { expect, tc };
