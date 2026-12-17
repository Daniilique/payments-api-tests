# Payments API tests

[![tests](https://github.com/Daniilique/payments-api-tests/actions/workflows/test.yml/badge.svg)](https://github.com/Daniilique/payments-api-tests/actions/workflows/test.yml)

A small card-payments API in the style of Stripe, and the Playwright test suite that checks it. The API exists to be tested: it is kept in memory, has no dependencies beyond Node, and has two bugs seeded on purpose for the suite to catch.

## Running it

```bash
npm install
npm test                  # starts the API and runs all 36 test cases
npm run test:ui           # Playwright UI: pick tests, see every request and response
npm run test:report       # HTML report of the last run
npm run typecheck         # type-check the API and the tests
npm start                 # just the API, on http://localhost:4180
npx playwright test --grep @refunds   # one area: auth, payments, validation, cards,
                                      # capture, refunds, idempotency, list, security
npx playwright test --grep @high      # only High-priority cases
npx playwright test -g "TC-28"        # one test case
```

No browser is needed: the tests talk to the API over HTTP with Playwright's request client.

GitHub Actions runs the type check and the full suite on every push to `main` and on every pull request. If a run fails, its HTML report is attached to the run as `playwright-report`.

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

- **A test plan first.** `tests/test-cases.csv` holds the 36 test cases with preconditions, steps and expected results, in a format Jira can import. Every test is one case: its title starts with the case id, and `tc('TC-xx')` tags it with the case's area and priority. `tests/traceability.spec.ts` fails if any case has no test.
- **One merchant per test.** The `api` fixture gives each test a fresh API key, which is a fresh, empty account. Tests never share data, need no cleanup and run in parallel.
- **The contract in schemas.** Every response is checked against a strict [zod](https://zod.dev) schema (`tests/support/schemas.ts`). A missing field fails a test, and so does an unexpected one, such as a leaked card number.
- **Techniques.** The cases use:
  - boundary values (amount 49/50 and 99 999 999/100 000 000; the expiry month)
  - equivalence classes (one case per kind of invalid input)
  - state transitions (authorised → captured → refunded, or cancelled)
  - concurrency (simultaneous captures, refunds and idempotent retries)
  - multi-tenant isolation
- **Known bugs are visible.** A test for a known bug is marked `test.fail()` with the reason. It passes while the bug is there, and it fails, as a signal to remove the marker, once the bug is fixed.

## Seeded bugs

Two realistic defects are left in `src/app.ts` on purpose. Each is marked `SEEDED BUG`, with the fix written next to it.

| Case | Bug | Why it matters |
|---|---|---|
| TC-28 | Refunds sent at the same time can together refund more than was captured. The amount is checked, then the code waits for the bank, and only then records the refund. | Money lost: a classic check-then-act race |
| TC-31 | Idempotency keys aren't tied to the merchant, so a second merchant who sends the same key gets the first merchant's payment back. | Data leak between customers |

Both tests have been checked in both directions: with the bug fixed, each one passes.

## Project structure

```
├── src/
│   ├── app.ts                  # the API: routes, validation, state, idempotency
│   ├── cards.ts                # Luhn check, card brand, declining test cards
│   ├── money.ts                # currencies, minimum and maximum amounts
│   └── server.ts               # starts the API on PORT (default 4180)
├── tests/
│   ├── *.spec.ts               # one file per area
│   ├── support/payments-api.ts # typed client: the API as one merchant sees it
│   ├── support/fixtures.ts     # `api` (a fresh merchant) and `newMerchant()`
│   ├── support/schemas.ts      # response contract and expectPayment/expectError helpers
│   ├── support/data.ts         # test cards, valid request bodies, expiry dates
│   ├── support/cases.ts        # reads test-cases.csv: tags and Jira keys
│   └── test-cases.csv          # the test plan, importable into Jira
└── playwright.config.ts        # starts the API, runs tests in parallel
```

After importing the CSV into Jira, set `JIRA_PROJECT` and `JIRA_KEY_OFFSET` in `tests/support/cases.ts`, so the report links each test to its Jira issue.
