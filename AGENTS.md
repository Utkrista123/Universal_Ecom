# AGENTS.md: Instructions for AI coding assistants

Read this file and `docs/SPEC.md` at the start of every session. If they conflict with a request, stop and ask me before continuing.

## Project in one paragraph

A multi-store e-commerce platform. One shared NestJS backend and one PostgreSQL database serve many stores (tenants). Each store has its own storefront frontend, products, customers and orders. Currently local development and client demo only; no production deployment yet.

## Tech stack

- Monorepo: pnpm workspaces + Turborepo
- API: NestJS (TypeScript, strict mode), Express adapter
- Database: PostgreSQL 18 via Prisma
- Cache and jobs: Redis + BullMQ
- Frontends: Next.js (App Router) + TypeScript + Tailwind
- Shared code: `packages/sdk` (typed API client generated from OpenAPI), `packages/ui` (components and design tokens), `packages/config` (TS, ESLint, Prettier)
- Local services via Docker Compose: Postgres, Redis, Mailpit
- Tests: Vitest unit tests, Supertest end-to-end tests against a real test database, Playwright for browser flows

## Repository layout

- `apps/api`: backend. Source in `src/modules/` (one folder per business area), `src/common/` (guards, filters, interceptors, decorators), `src/infra/` (database, Redis, queue, email, storage, payment providers), `src/config/`
- `apps/admin`: merchant and platform dashboard
- `apps/storefront`: first store's frontend
- `packages/*`: shared libraries
- `docs/SPEC.md`: decisions, scope, data model. This is the source of truth.

## Commands

- `pnpm install`: install dependencies
- `pnpm dev:services`: start Postgres, Redis, Mailpit
- `pnpm dev`: run all apps in dev mode
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`: run across the workspace
- `pnpm db:migrate:test`: apply API migrations to the isolated test database
- `pnpm db:seed`: seed local demo stores; refuses to run outside local development/test
- `pnpm test:e2e`: run API end-to-end tests against the test database
- `pnpm test:isolation`: run API tenant isolation end-to-end tests
- `pnpm test:e2e:other`: run API end-to-end tests outside the isolation suite
- `pnpm --filter api <script>`: run a script in one package

Run lint, typecheck and relevant tests after every change and report the results. Do not say a task is done if they fail.

## Non-negotiable rules (multi-tenancy)

1. Every store-owned table has a required `store_id` with a foreign key and an index.
2. Uniqueness is always per store (for example slug + `store_id`, SKU + `store_id`).
3. Never trust a `store_id` from a request body, URL or query string. Derive it from the verified store key or the authenticated token.
4. Feature code uses TenantDbService (ambient db for requests, forStore(id) for jobs and scripts). Global staff identity and authorization access uses only the narrow StaffIdentityRepository in infra/database; platform store administration and audit access uses only StoreAdminGlobalService in infra/database. Do not inject a general PrismaService into feature modules. PrismaService and the generated client are only allowed in infra/database (including StaffIdentityRepository and StoreAdminGlobalService), the store resolver repository, the seed and tests (enforced by lint). Raw SQL on tenant tables is not allowed.
5. Cache keys start with `store:{storeId}:`. Never cache cart totals, stock at checkout, payment status or anything personal without the customer in the key.
6. Background jobs carry `storeId` in their payload and restore the tenant context before touching data.
7. Storage paths start with `stores/{storeId}/`.
8. Every new API route must be added to the cross-store isolation test list.
9. Code in the backend must never contain store-specific logic (no "if this is Store B"). Build it as a setting or flag instead.
10. Every controller or handler must declare exactly one route scope decorator (`@GlobalRoute`, `@StorefrontRoute`, `@StaffRoute`, `@PlatformRoute`). Tenant data comes from `TenantContextService`, never from request input.
11. When adding a store-owned table, add its isolation fixture in test/ or the isolation tests fail.
12. Customer routes use `@StorefrontRoute()` plus `@CustomerAuth()`; never read the customer id from request input; only from `AuthContextService`.

## Non-negotiable rules (money, orders, auth)

- Money is stored as integers in the smallest unit (paisa) plus a currency code. Never use floats or decimals for money.
- The server calculates all prices, shipping, tax and totals. Never trust amounts sent by the client.
- Order lines copy product title, SKU, price and tax at purchase time. They never reference live product data for those values.
- Stock is reduced with one atomic conditional database statement inside the order transaction. Never read, check in code, then write.
- Order placement requires an `Idempotency-Key` and must be safe to retry.
- Payment state is only changed after server-to-server verification with the provider. Never mark an order paid from a redirect URL.
- Webhooks: verify the signature on the raw body, ignore duplicate event IDs, respond fast and do the work in a job.
- Order status changes go through the state machine file only. Any other transition is rejected.
- Hash passwords with argon2id. Access tokens are short-lived JWTs; refresh tokens are random, stored hashed, rotated on use. Customer and staff auth are completely separate routes, secrets and guards.
- Never store tokens in `localStorage`. Use httpOnly, Secure, SameSite cookies.
- Never log passwords, tokens, full request bodies or card data. Redact secrets.
- Customer and staff auth never share secrets, routes or tables. Never log tokens, password hashes or token hashes.

## Coding conventions

- TypeScript strict mode. No `any` without a comment explaining why.
- Controllers only translate HTTP. Business rules live in services.
- A module may use another module only through that module's exported service, never by querying its tables directly.
- Validate every input with a schema (DTO or Zod). Reject unknown fields.
- All routes are prefixed `/v1`. Errors use one shared shape: code, human message, request ID.
- Prefer small, focused functions and clear names over comments. Comment the "why", not the "what".
- Archive instead of delete for anything that orders may reference.
- Use cursor-based pagination on list endpoints and cap page size.
- Follow the existing patterns in the repo before inventing new ones.
- Every new route needs OpenAPI tags and documented request/response schemas.

## Database and migrations

- Use Prisma migrations only. Never edit a migration that has been committed; create a new one.
- Review every generated migration before applying: check for missing `store_id`, missing indexes and missing constraints (non-negative price, non-negative stock).
- Use the expand-then-contract approach: add new things first, remove old things in a later release.
- Never reset or wipe the development database without asking me first.

## Testing expectations

- E2E tests need Docker services running and `pnpm db:migrate:test` applied; run `pnpm test:e2e`. E2E refuses to run unless the database name ends in _test.
- Write tests before or together with code for anything involving money, login, permissions or store separation.
- Required test types for new routes: happy path, validation failure, wrong role, and wrong store (Store B must not see or change Store A's data).
- Use a separate `commerce_test` database. Never mock our own database layer.
- A new storefront route must be added to `test/isolation/route-isolation-cases.ts` and a new store-owned table needs an isolation fixture; the isolation suite is a separate CI gate and must never be skipped.
- A new @CustomerAuth route must be registered with auth "customer" in `test/isolation/route-isolation-cases.ts`.
- When fixing a bug, first add a test that fails because of it.

## How I want you to work

1. Work on one step at a time. Do only what I asked. Do not add features from the "out of scope" list in `docs/SPEC.md`.
2. Before writing code for a non-trivial task, give me a short plan (what files change and why) and wait for approval.
3. Keep changes small and reviewable. One logical change per commit.
4. Commit messages use the format `type: short description` (feat, fix, chore, docs, test, refactor).
5. Explain unfamiliar patterns in plain English, with a short analogy first and code second. I am a solo developer who needs to understand and debug everything you write.
6. If something is ambiguous or you must make an assumption, state it clearly before proceeding.
7. If a command fails, read the error. If it is a failure of the checks you are iterating on (typecheck, lint, format, unit tests) caused by your own edits, fix it and rerun, as many times as needed, without stopping. Stop and report only for real blockers: a missing package, a schema or migration change, no network or database access, an unsafe or destructive command, or a conflict with my instructions.
8. Never install a new dependency without telling me what it is, why it is needed, and what the alternatives are. Pin versions and avoid packages published in the last two weeks.
9. Never touch `.env` files. Update `.env.example` when you add a variable.
10. Do not run destructive commands (dropping databases, `git reset --hard`, `rm -rf`, force pushes) without my explicit approval.
11. When finishing a task, give a short summary: what changed, what you tested, what is still open.

## Environment notes

- I develop in WSL2 Ubuntu on Windows. The project lives in the Linux home folder (`~/projects/Unviersal_Ecom`), not under `/mnt/c`. Run all commands in the Ubuntu terminal.
- Local store hosts: `store-a.localhost` and `store-b.localhost`.
- Ports: API (set in `.env`), Postgres 5433, Redis 6379, Mailpit SMTP 1025, Mailpit UI 8025.

## Current status

- Phase 8d adds customer-owned order lists/details, guest confirmation reads via X-Order-Token, and staff lists/details/fulfilment changes under orders.fulfil. See docs/SPEC.md for route and response contracts and pending live database checks. Placement/replay receipts retain initial UNPAID/PENDING; read routes show live statuses.
- Fulfilment changes must use order-state-machine.ts. PENDING -> PROCESSING/CANCELLED, PROCESSING -> SHIPPED/CANCELLED, SHIPPED -> DELIVERED; DELIVERED and CANCELLED are final. Never change payment status through fulfilment.
- Cancellation transaction order: read and validate, conditionally update old status, restock through CatalogPurchasingService in ascending variant ID order, write the STAFF event, return live detail. A lost update returns ORDER_STATE_CHANGED before restock. Invalid transitions return INVALID_ORDER_TRANSITION. Missing tracked inventory returns RESTOCK_FAILED and rolls back everything; log only orderId and variantId as business fields.
- Restock uses CURRENT trackStock, not purchase-time tracking. Skip null variant links and currently untracked variants, aggregate repeated variants, and atomically increment each tracked row once. Event ordering is createdAt ASC, id ASC. List itemCount means total units.
- Lists order by createdAt DESC, id ASC. Use the tenant-bound Prisma composite cursor to retain database timestamp precision. Signed, audience-bound cursors reject tampering with INVALID_CURSOR. Never put X-Order-Token in URLs or logs. All order reads and fulfilment changes send no-store and the documented Vary headers.
- Phase 8e is complete for the local demo. `pnpm db:seed -- --reset-orders` resets only demo-store checkout data, counters and catalog inventory, then seeds five valid orders per store. The focused live safety file is `apps/api/test/phase8e-order-safety.e2e-spec.ts`; it requires `commerce_test` and is not run in static verification here.
- Deferred Phase 8 gaps are guest cart merge, cart expiry cleanup, unpaid-order expiry, mark-COD-paid policy, cancellation's current-`trackStock` limitation, and cursor invalidation after secret rotation.
- Keep the transaction lock order fixed. Claim the idempotency key, convert the cart, validate and price lines, decrement tracked inventory in ascending variant ID order, increment the store counter, write the order, lines and event, then complete the claim.
- Replay matching store, key, cart, customer and normalized request with original UNPAID/PENDING statuses. Recover unique races outside the transaction. Derive confirmation tokens with ORDER_CONFIRMATION_SECRET and a store/order HMAC. Never persist or log tokens.
