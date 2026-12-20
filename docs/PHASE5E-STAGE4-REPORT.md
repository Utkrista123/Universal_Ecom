# Phase 5e Stage 4 Verification Report

## Scope

Stage 4 verifies authentication boundaries and live authorization state across customer, staff, platform, and store resolution paths. It includes mutation checks, request and response log-secret checks, and the Stage 3 refresh-family race regressions.

## Baseline and concurrency

- Full API E2E baseline: **1,640 passed**.
- Deterministic refresh-family race tests: **10/10 runs passed** after the production fix.
- HTTP concurrency suite: **4 cells × 20 rounds**. Each round used 10 parallel requests and a fresh principal.
- Measured test-app in-flight peak: **10**; adapter pool maximum: **10**; test-database connection peak: **13**, including the dedicated sampler connection.
- The concurrency cells covered same-token refresh, distinct valid refresh tokens, logout racing refresh, and password change racing refresh. Their assertions checked settled family state and returned access-token validity, without sleeps for ordering.

## Mutation results

| Mutant                                       | Result            | Evidence                                                                                                         |
| -------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| 01 store-key revocation                      | Detected          | Store resolver revocation test failed under mutation.                                                            |
| 02 customer session tenant filter            | Detected          | CustomerSession unique-read scope test failed.                                                                   |
| 03 customer session revocation               | Detected          | Customer live-state guard test failed.                                                                           |
| 04 staff live role                           | Detected          | Owner-to-staff permission downgrade test failed.                                                                 |
| 05 platform live flag                        | Detected          | Platform demotion test failed.                                                                                   |
| 06 wrong audience                            | Detected          | Customer, staff, and platform wrong-audience matrix cases failed.                                                |
| 07 reuse family revocation                   | Detected          | Customer and staff reuse-after-grace cases failed.                                                               |
| 08 family lock skipped                       | Detected          | Named deterministic family-revocation race tests failed.                                                         |
| 09 request body logged                       | Detected          | Auth log-secret test found a body secret in the captured request log.                                            |
| 10 Authorization redaction disabled          | Detected          | Auth log-secret test found the Authorization value in captured logs.                                             |
| 11 guard equality and session filter removed | Expected survivor | The store-scoped `Customer.findUnique` still rejected the cross-store principal.                                 |
| 12 all three customer store checks removed   | Detected          | Store A customer token under Store B key was accepted by the mutation, so the cross-store HTTP assertion failed. |

All 12 results matched their declarations: 11 detected mutants and one expected survivor. The mutation runner checks a clean-tree baseline, typechecks before each mutant, compares normalized exact test names, restores each patch, and reruns the affected tests green.

## Log-secret coverage

The captured-log e2e case proves capture first, then checks request-end logs and scans every captured line. It covers access and refresh tokens, store keys, passwords in login/register/change-password bodies, refresh tokens in request and error-response JSON bodies, cookie and Authorization headers, `Set-Cookie`, validation-failure and 500 error paths, password hashes, and token hashes. The 500 route accepts either pino-http request-end message while retaining its exact 500 status assertion.

Credential-shaped text and database URL passwords are scrubbed on application error-log paths. Prisma errors are logged by class, code, and model; their raw message and stack are omitted because Prisma messages can contain invocation arguments. Scrubbing is best effort and does not itself protect infrastructure logs or process-level crash output.

## Production fixes and red-to-green evidence

### Refresh and family-revocation race

The deterministic insert-gate reproduction exposed that a refresh could create a replacement session after logout had revoked its family. The customer and staff reproductions were red before the fix. A family-scoped PostgreSQL transaction advisory lock now serializes refresh with logout, logout-all, reuse revocation, password-change revocation, and other existing-family writes. After the fix, the deterministic race suite passed **10/10**; the concurrency suite passed all four cells for 20 rounds each. Multi-family revocation also locks family IDs in sorted order before the predicate revocation statement.

### Query-string request-log leak

The request logger initially retained query values in its URL field, which could expose credential-shaped query parameters. The query-log regression was red with the raw URL and green after the serializer removed query and fragment text. Route templates are not substituted: the emitted path remains the actual path without its query string.

### Disabled or deleted staff refresh

The disabled-user and deleted-user refresh cases exposed invalid state handling in the staff refresh path, including a database failure path that could produce a server error. The tests were kept with the production fix and were red before it. The refresh flow now checks that the user is active before marking the old refresh token used or creating a replacement, and returns the generic `401 INVALID_REFRESH_TOKEN` response for disabled and unknown/deleted users.

### Error-log scrubbing

The log capture showed error text containing `password=hunter2` and `password=secret`. The initial scrubber regression was red on those strings; the fix masks credential-shaped assignments and database URL passwords. Prisma errors are summarized without message or stack. The unit scrubber checks and the captured-log secret scan passed after the changes. The runner also detected mutants that log request bodies or disable Authorization redaction.

## Known gaps and backlog

- Decide and implement an absolute lifetime for customer and staff refresh-token families.
- Add staff password change and define whether it preserves the current family while revoking other families.
- When account-disable routes/services are added, revoke every account session in the disable transaction; re-enabling must not revive old access or refresh tokens.
- A login that verified the old password can insert a new customer family concurrently with password change. Add a credentials version captured at verification and checked at family insertion.
- Add a short transaction-local family-lock `lock_timeout` and map timeout errors to generic `503 SERVICE_UNAVAILABLE`.
- Domain removal does not currently affect CORS because CORS uses global origins. Add a live domain-removal CORS test if CORS becomes store-domain-aware.
- Production does not configure Prisma/PostgreSQL pool sizing. Capacity-test and set pool limits before deployment.
- Staff and platform throttle counters are process-local until Phase 11 shared storage is implemented.

## Phase 16 operational review

- Set and capacity-test database pool sizing against expected API instances and worker connections.
- Inspect stdout, stderr, and fatal crash output; application scrubbers cannot guarantee sanitization of runtime-generated crash traces.
- Redact credentials and sensitive paths in CDN, reverse-proxy, and host access logs.
- Configure Sentry `beforeSend` to remove credentials from URLs, headers, request bodies, and error messages.
- Test rolling deployments with strict unknown-claim rejection, ensuring all active issuer versions emit claims accepted by every verifier during the rollout window.
