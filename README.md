# Payments API tests

[![tests](https://github.com/Daniilique/payments-api-tests/actions/workflows/test.yml/badge.svg)](https://github.com/Daniilique/payments-api-tests/actions/workflows/test.yml)

A small card-payments API in the style of Stripe, the Playwright test suite that checks it, Pact contract tests with a consumer service, and k6 load tests. The API exists to be tested: it is kept in memory, has no dependencies beyond Node, and has two bugs seeded on purpose for the suite to catch.

## Running it

Needs Node 22 (`nvm use` picks it up from `.nvmrc`).

```bash
npm install
npm test                  # starts the API and runs the 37 functional test cases, plus the contract tests
npm run test:ui           # Playwright UI: pick tests, see every request and response
npm run test:report       # HTML report of the last run
npm run typecheck         # type-check the API, the tests and the load tests
npm run perf              # load test (TC-38, TC-39), about 2 minutes; needs k6
npm run perf:spike        # spike test (TC-40, TC-39), about 1.5 minutes
npm run perf:smoke        # 15-second check of the load-test script
npm start                 # just the API, on http://localhost:4180
npx playwright test --grep @refunds   # one area: auth, payments, validation, cards,
                                      # capture, refunds, idempotency, list, security
npx playwright test --grep @high      # only High-priority cases
npx playwright test -g "TC-28"        # one test case
npx playwright test --project=consumer # only the Checkout contract tests
```

No browser is needed: the tests talk to the API over HTTP with Playwright's request client.

GitHub Actions runs the type check and the full suite on every push to `main` and on every pull request. If a run fails, its HTML report is attached to the run as `playwright-report`. A second job runs the load and spike tests in parallel and attaches their reports as `k6-reports`.

## The API

Authenticate with `Authorization: Bearer sk_test_<8–64 letters or digits>`. **Every key is its own merchant account**, so any new key starts with no payments.

| Request | Does |
|---|---|
| `POST /v1/payments` | Charge a card: `amount` (whole minor units, such as cents), `currency` (eur, usd, gbp, jpy), `card` {number, exp_month, exp_year, cvc}, optional `capture: false` to authorise only, optional `description` |
| `GET /v1/payments/:id` | One payment |
| `GET /v1/payments?limit=&starting_after=` | Your payments, newest first, in pages |
| `POST /v1/payments/:id/capture` | Capture an authorised payment, optionally only part (`amount`) |
| `POST /v1/payments/:id/cancel` | Cancel an authorised payment |
| `POST /v1/payments/:id/refunds` | Refund all or part (`amount`) of a captured payment |
| `GET /health` | Liveness check, no key needed |

- **Idempotency.** Any POST can carry an `Idempotency-Key` header. A retry with the same key and body gets the stored response back (with `Idempotent-Replayed: true`) instead of charging again. The same key with a different body gets 409.
- **Errors.** They look like `{"error": {"type", "code", "message", "param"?}}`. `param` names the field at fault.
- **Test cards.** Any number that passes the Luhn check is approved, except two: `4000 0000 0000 0002` is declined and `4000 0000 0000 9995` has insufficient funds. A card is valid through its expiry month.
- **Card details.** Responses show the card's brand and last four digits only: never the full number or the CVC.

## How the tests are built

- **A test plan first.** `tests/test-cases.csv` holds the 37 test cases with preconditions, steps and expected results, in a format Jira can import. Every test is one case: its title starts with the case id, and `tc('TC-xx')` tags it with the case's area and priority. `tests/traceability.spec.ts` fails if any case has no test.
- **One merchant per test.** The `api` fixture gives each test a fresh API key, which is a fresh, empty account. Tests never share data, need no cleanup and run in parallel.
- **The contract in schemas.** Every response is checked against a strict [zod](https://zod.dev) schema (`tests/support/schemas.ts`). A missing field fails a test, and so does an unexpected one, such as a leaked card number.
- **Techniques.** The cases use:
  - boundary values (amount 49/50 and 99 999 999/100 000 000; the expiry month)
  - equivalence classes (one case per kind of invalid input)
  - state transitions (authorised → captured → refunded, or cancelled)
  - concurrency (simultaneous captures, refunds and idempotent retries)
  - multi-tenant isolation
- **Known bugs are visible.** A test for a known bug is marked `test.fail()` with the reason. It passes while the bug is there, and it fails, as a signal to remove the marker, once the bug is fixed.

## Contract tests (Pact)

The schema tests above guard the whole API. Contract tests answer a narrower question: will this change break a service that uses the API? They are written from the user's side, in the style of consumer-driven contracts.

- **The consumer.** `consumer/checkout-client.ts` is a small "Checkout" service that charges orders, looks payments up and refunds them. Treat it as another team's code.
- **Its contract.** `consumer/checkout.pact.ts` runs that client against a Pact mock of the API and records 5 interactions in `pacts/Checkout-PaymentsAPI.json`: a charge, a declined card, a lookup, an unknown payment and a partial refund. Responses list only the fields Checkout reads, with matchers (an id that looks like `pay_…`, any whole number) rather than fixed values.
- **The provider check.** TC-37 (`tests/contract.spec.ts`) replays every interaction against the real API. It sets up provider states first: for "a captured payment of 2000 EUR exists", it creates the payment and passes its id into the request path. It also swaps in a fresh API key, so the run is its own merchant.

The `consumer` project runs before the API tests, so the contract is always recorded fresh. These checks were done by temporarily changing the API:

| Change to the API | Contract test (TC-37) | Strict schema test (TC-04) |
|---|---|---|
| Rename `card.last4` | Fails: `$.card` is missing `last4` | Fails |
| Change the decline code to `do_not_honor` | Fails: expected `card_declined` | Passes (not its job) |
| Add a field Checkout doesn't read | Passes | Fails |

The contract file is committed, so a change to it shows up in review. With more teams, it would go to a Pact Broker, and a `can-i-deploy` check would gate each release.

## Performance tests (k6)

The functional tests check that each answer is right. The load tests check that answers stay right, and fast enough, when many shoppers pay at once. They need [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) (`brew install k6` on a Mac). `perf/run.mjs` starts the API on port 4185, runs one profile, stops the API and fails if any threshold fails.

**Traffic.** Each k6 virtual user is a merchant's checkout. Every iteration is one shopper:

| Share | Journey | Requests |
|---|---|---|
| 60% | Pay now | charge |
| 15% | Authorise, capture later | charge (capture: false), capture |
| 13% | Pay, then return half | charge, refund, get |
| 7% | Client retries at once with the same Idempotency-Key | two charges in parallel |
| 5% | Declined card | charge → 402 |

Meanwhile, merchants list their latest payments and open one.

**Profiles.**

| Command | Case | Shape | Passes when |
|---|---|---|---|
| `npm run perf` | TC-38 | 5 → 50 checkouts/s over 30 s, held 60 s, then down | p95 under 150 ms for charge, capture and refund; p99 under 300 ms for charges; p95 under 50 ms for a lookup and 100 ms for a list; under 1% errors; no checkout dropped |
| `npm run perf:spike` | TC-40 | 50/s, a jump to 300/s for 20 s, back to 50/s | under 1% errors throughout; latency after the spike as fast as before it |
| both | TC-39 | after the run | every payment of every merchant adds up: refunded ≤ captured ≤ amount, status matches the amounts, each retried pair made one payment |

The latency targets allow for the 25 ms the API spends waiting on "the bank" for every charge, capture and refund. Correctness is a hard target: one wrong amount fails the run.

**Results.** Each run prints the thresholds and writes to `perf-results/`: `<profile>-report.html` (k6's dashboard: latency, request rate and errors over time) and `<profile>-summary.json`.

A local run (Apple Silicon, Node 22) handled the load profile at 50 checkouts a second with p95 of 28 ms for charges, and the spike at 300 a second with no errors, checking about 4,000 and 9,750 payments. Absolute numbers depend on the machine; the thresholds are the contract.

**Checked in both directions.** With the bank delay raised from 25 to 200 ms, the latency thresholds fail. With partial refunds marked as fully refunded, the money check lists every broken payment and fails.

The API is in memory on one Node process, so these runs show the method rather than production capacity. Against a real system the same scripts would point at a staging environment (`BASE_URL`) with production-like data, and the targets would come from the service's SLOs.

## Seeded bugs

Two realistic defects are left in `src/app.ts` on purpose. Each is marked `SEEDED BUG`, with the fix written next to it.

| Case | Bug | Why it matters |
|---|---|---|
| TC-28 | Refunds sent at the same time can together refund more than was captured. The amount is checked, then the code waits for the bank, and only then records the refund. | Money lost: a classic check-then-act race |
| TC-31 | Idempotency keys aren't tied to the merchant, so a second merchant who sends the same key gets the first merchant's payment back. | Data leak between customers |

Both tests have been checked in both directions: with the bug fixed, each one passes.

## Project structure

```
├── consumer/
│   ├── checkout-client.ts      # the Checkout service's API client (the Pact consumer)
│   └── checkout.pact.ts        # its contract tests: write pacts/Checkout-PaymentsAPI.json
├── pacts/                      # the recorded contract
├── perf/
│   ├── checkout.ts             # k6 load, spike and smoke profiles, thresholds, the money check
│   ├── payments.ts             # the API as a checkout calls it, for k6
│   └── run.mjs                 # starts the API, runs one profile, stops the API
├── src/
│   ├── app.ts                  # the API: routes, validation, state, idempotency
│   ├── cards.ts                # Luhn check, card brand, declining test cards
│   ├── money.ts                # currencies, minimum and maximum amounts
│   └── server.ts               # starts the API on PORT (default 4180)
├── tests/
│   ├── *.spec.ts               # one file per area; contract.spec.ts verifies the pact
│   ├── support/payments-api.ts # typed client: the API as one merchant sees it
│   ├── support/fixtures.ts     # `api` (a fresh merchant) and `newMerchant()`
│   ├── support/schemas.ts      # response contract and expectPayment/expectError helpers
│   ├── support/data.ts         # test cards, valid request bodies, expiry dates
│   ├── support/cases.ts        # reads test-cases.csv: tags and Jira keys
│   └── test-cases.csv          # the test plan (40 cases), importable into Jira
└── playwright.config.ts        # starts the API; consumer project, then the API tests, in parallel
```

After importing the CSV into Jira, set `JIRA_PROJECT` and `JIRA_KEY_OFFSET` in `tests/support/cases.ts`, so the report links each test to its Jira issue.
