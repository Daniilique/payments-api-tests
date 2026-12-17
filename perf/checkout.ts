// Load tests for the payments API (k6). Run them with npm: `npm run perf` (load),
// `npm run perf:spike` or `npm run perf:smoke`. perf/run.mjs starts the API first.
//
//   load  - TC-38 and TC-39: a busy hour of checkout traffic, ramped up and held, with latency
//           and error targets per endpoint, then every payment checked for correct money.
//   spike - TC-40 and TC-39: traffic jumps sixfold for 20 s; errors stay under 1% and latency
//           is back to normal once the spike is over.
//   smoke - a few requests a second for 15 s, to check the script itself.

import { sleep } from 'k6';
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';
import { Options, Scenario } from 'k6/options';
import {
  allPayments, apiCheck, apiFail, capture, charge, chargeTwiceAtOnce, DECLINED, getPayment, json,
  listPayments, merchantKey, moneyProblems, Payment, randomAmount, refund,
} from './payments.ts';

const PROFILE = (__ENV.PROFILE || 'load') as 'load' | 'spike' | 'smoke';

const paymentsVerified = new Counter('payments_verified');
const moneyErrors = new Counter('money_errors');

// Per-endpoint latency targets. The API waits 25 ms on "the bank" for every charge, capture and
// refund, so those can't be faster than that.
const latency = {
  'http_req_duration{name:charge}': ['p(95)<150', 'p(99)<300'],
  'http_req_duration{name:capture}': ['p(95)<150'],
  'http_req_duration{name:refund}': ['p(95)<150'],
  'http_req_duration{name:get}': ['p(95)<50'],
  'http_req_duration{name:list}': ['p(95)<100'],
};

// Correct answers matter more than fast ones: a wrong amount is never acceptable.
const correctness = {
  http_req_failed: ['rate<0.01'],
  'checks{kind:api}': ['rate>0.99'],
  // TC-39: teardown checks every payment; it must find some, and none may be wrong.
  payments_verified: ['count>0'],
  money_errors: ['count==0'],
};

const browseScenario = (rate: number, duration: string, startTime = '0s'): Scenario => ({
  executor: 'constant-arrival-rate', exec: 'browse', rate, timeUnit: '1s', duration, startTime,
  preAllocatedVUs: 5, maxVUs: 20,
});

const PROFILES: Record<typeof PROFILE, { scenarios: Record<string, Scenario>; thresholds: Options['thresholds'] }> = {
  smoke: {
    scenarios: {
      shoppers: { executor: 'constant-arrival-rate', exec: 'shopper', rate: 3, timeUnit: '1s', duration: '15s', preAllocatedVUs: 5, maxVUs: 10 },
      merchants: browseScenario(1, '15s'),
    },
    thresholds: { ...correctness, ...latency },
  },
  load: {
    scenarios: {
      // Checkouts per second: ramp up to 50, hold for a minute, ramp down.
      shoppers: {
        executor: 'ramping-arrival-rate', exec: 'shopper', startRate: 5, timeUnit: '1s',
        preAllocatedVUs: 20, maxVUs: 100, tags: { tc: 'TC-38' },
        stages: [{ target: 50, duration: '30s' }, { target: 50, duration: '60s' }, { target: 0, duration: '15s' }],
      },
      // Merchants looking at their dashboards meanwhile.
      merchants: { ...browseScenario(5, '105s'), tags: { tc: 'TC-38' } },
    },
    // Every arrival must get a virtual user: a dropped checkout is a lost sale.
    thresholds: { ...correctness, ...latency, dropped_iterations: ['count==0'] },
  },
  spike: {
    scenarios: {
      // 50 checkouts a second, then 300 for 20 s (a flash sale), then back to 50.
      spike: {
        executor: 'ramping-arrival-rate', exec: 'shopper', startRate: 50, timeUnit: '1s',
        preAllocatedVUs: 50, maxVUs: 400, tags: { tc: 'TC-40', phase: 'spike' },
        stages: [
          { target: 50, duration: '20s' }, { target: 300, duration: '5s' }, { target: 300, duration: '20s' },
          { target: 50, duration: '5s' },
        ],
      },
      // Normal traffic after the spike: it must be served as fast as before.
      recovery: {
        executor: 'constant-arrival-rate', exec: 'shopper', rate: 50, timeUnit: '1s', duration: '30s', startTime: '50s',
        preAllocatedVUs: 20, maxVUs: 100, tags: { tc: 'TC-40', phase: 'recovery' },
      },
    },
    thresholds: {
      ...correctness,
      'http_req_duration{phase:recovery}': ['p(95)<150'],
      'http_req_duration{phase:recovery,name:charge}': ['p(99)<300'],
    },
  },
};

export const options: Options = {
  scenarios: PROFILES[PROFILE].scenarios,
  thresholds: PROFILES[PROFILE].thresholds,
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

// The highest virtual-user id this profile can start: teardown checks each one's merchant.
const MAX_VU = Object.values(PROFILES[PROFILE].scenarios)
  .reduce((n, s) => n + ((s as { maxVUs?: number }).maxVUs ?? 0), 0);

export function setup() {
  // A fresh set of merchants for every run, so runs against the same server don't mix.
  return { run: Date.now().toString(36) };
}

/** One shopper at checkout. The mix is roughly what a card gateway sees. */
export function shopper(data: { run: string }) {
  const key = merchantKey(data.run, exec.vu.idInTest);
  const amount = randomAmount();
  const r = Math.random();

  if (r < 0.60) {
    // Pay now: authorise and capture in one step.
    const res = charge(key, amount);
    const p = json<Payment>(res);
    apiCheck(res, {
      'charge: 201': (x) => x.status === 201,
      'charge: succeeded for the full amount': () => p?.status === 'succeeded' && p.amount_captured === amount,
    });
  } else if (r < 0.75) {
    // Hotel or rental: authorise now, capture later.
    const auth = json<Payment>(charge(key, amount, { capture: false }));
    if (!auth?.id) return apiFail('authorise: got a payment');
    const res = capture(key, auth.id);
    const p = json<Payment>(res);
    apiCheck(res, { 'capture: succeeded for the full amount': () => res.status === 200 && p?.amount_captured === amount });
  } else if (r < 0.88) {
    // Pay, then return half of the order.
    const paid = json<Payment>(charge(key, amount));
    if (!paid?.id) return apiFail('charge: got a payment');
    const half = Math.floor(amount / 2);
    const res = refund(key, paid.id, half);
    apiCheck(res, { 'refund: 201 for half the amount': (x) => x.status === 201 && json<{ amount: number }>(x)?.amount === half });
    const after = json<Payment>(getPayment(key, paid.id));
    apiCheck(res, { 'refund: payment shows the refunded amount': () => after?.amount_refunded === half });
  } else if (r < 0.95) {
    // A client that retries at once with the same Idempotency-Key must charge the card once.
    const [a, b] = chargeTwiceAtOnce(key, amount, `perf-${data.run}-${exec.vu.idInTest}-${exec.scenario.iterationInTest}`);
    const pa = json<Payment>(a), pb = json<Payment>(b);
    const replays = [a, b].filter((x) => x.headers['Idempotent-Replayed'] === 'true').length;
    apiCheck(a, { 'idempotent retry: both 201': () => a.status === 201 && b.status === 201 });
    apiCheck(a, { 'idempotent retry: one payment, one replay': () => !!pa?.id && pa.id === pb?.id && replays === 1 });
  } else {
    // A declined card: 402 with the reason, and no payment.
    const res = charge(key, amount, { number: DECLINED });
    apiCheck(res, { 'decline: 402 card_declined': (x) => x.status === 402 && json<{ error: { code: string } }>(x)?.error.code === 'card_declined' });
  }
}

/** A merchant looking at the dashboard: the latest payments, then one of them. */
export function browse(data: { run: string }) {
  // Look at a shopper's merchant, so reads run alongside that merchant's writes.
  const key = merchantKey(data.run, 1 + Math.floor(Math.random() * 20));
  const res = listPayments(key, 20);
  const page = json<{ data: Payment[] }>(res);
  apiCheck(res, { 'list: 200 with at most 20 payments': (x) => x.status === 200 && !!page && page.data.length <= 20 });
  if (page?.data.length) {
    const one = getPayment(key, page.data[0].id);
    apiCheck(one, { 'get: 200': (x) => x.status === 200 });
  }
  sleep(0.1);
}

/** TC-39: after the run, every payment of every merchant still adds up. */
export function teardown(data: { run: string }) {
  for (let vu = 1; vu <= MAX_VU; vu++) {
    for (const p of allPayments(merchantKey(data.run, vu))) {
      paymentsVerified.add(1, { tc: 'TC-39' });
      const problems = moneyProblems(p);
      if (problems.length) {
        moneyErrors.add(problems.length, { tc: 'TC-39' });
        console.error(`${p.id}: ${problems.join(', ')}`);
      }
    }
  }
}
