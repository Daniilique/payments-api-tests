# CLAUDE.md

A small in-memory card-payments API (`src/`, plain Node `http`, no framework) and the Playwright API test suite for it (`tests/`). See README.md for the API and commands.

## Conventions

- `npm test` starts the API via `webServer` (port 4180) and runs the tests in parallel. `npm run typecheck` covers `src/` and `tests/`. CI (`.github/workflows/test.yml`, Node 22, 1 retry, no browser install) runs both on every push and PR and uploads the HTML report on failure.
- Each API key is its own merchant account. Tests get a fresh key from the `api` fixture, or several from `newMerchant()`, so they never share state. Never add a reset endpoint or shared fixtures data.
- `tests/test-cases.csv` is the test plan, also imported into Jira. Every test title starts with its case id and passes `tc('TC-xx')`; `traceability.spec.ts` enforces this and the case count (40). Performance cases (TC-38 to TC-40) are covered by k6 code in `perf/` tagged `tc: 'TC-xx'` instead. When a case's wording changes, edit the CSV too.
- Check responses with the helpers in `tests/support/schemas.ts` (`expectPayment`, `expectRefund`, `expectList`, `expectError`). The schemas are strict: a new response field must be added there.
- Wrap multi-part checks in `test.step()`, named in the CSV's words.
- `src/app.ts` has two **seeded bugs** (marked `SEEDED BUG`, TC-28 and TC-31), kept on purpose as targets for the suite. Don't fix them unless asked. Their tests use `test.fail(true, reason)`. A real bug found later gets the same treatment, with the fix in a comment.
- Amounts are integers in minor units. Never use floats for money.
- Node 22 is required (`.nvmrc`; Pact loads an ES-module-only dependency with `require`).

## Load tests (k6)

- `perf/` holds the k6 scripts, in TypeScript (k6 runs `.ts` directly; imports keep the `.ts` extension). They are type-checked with `perf/tsconfig.json` (k6 types, no Node), which `npm run typecheck` includes.
- `npm run perf` / `perf:spike` / `perf:smoke` go through `perf/run.mjs`, which starts its own API on port 4185 (not 4180, so it never meets a dev server; and not 4190, which `fetch` refuses as a reserved port).
- Each k6 virtual user is its own merchant (`merchantKey(run, vu)`); `teardown` lists every merchant's payments and checks the money rules (`moneyProblems`). Keep new journeys inside one merchant.
- Name every request (`tags.name`) so per-endpoint thresholds apply. A 402 is an expected status, not a failure.
- CI runs `perf` and `perf:spike` in a separate job and uploads `perf-results/` as `k6-reports`.

## Contract tests (Pact)

- `consumer/` is the Checkout service, a Pact consumer, plus its tests (`*.pact.ts`, Playwright project `consumer`). They rewrite `pacts/Checkout-PaymentsAPI.json` on every run; commit it when it changes.
- The `api` project depends on `consumer`, so TC-37 (`tests/contract.spec.ts`) always verifies a fresh contract against the running API.
- Consumer responses list only the fields Checkout reads, with matchers. Don't paste whole API responses into them.
- A new `given(...)` state in the consumer needs a matching handler in `stateHandlers` in `tests/contract.spec.ts`. Ids created there go back to the contract via `fromProviderState`.
