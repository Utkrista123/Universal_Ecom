# Tenant isolation guide

Think of the API as a hotel: the store key is the guest's room key, and every database operation is checked against that room. A request cannot pick another room by adding an ID to its URL or body.

## One storefront request

```mermaid
sequenceDiagram
  participant C as Client
  participant T as Throttler
  participant G as Route scope guard
  participant R as Store resolver and cache
  participant X as Tenant context
  participant H as Controller
  participant D as TenantDbService scoped client
  participant P as Postgres
  C->>T: Request with X-Store-Key
  T->>G: Continue after rate check
  G->>R: Resolve key hash
  R-->>G: Store profile
  G->>X: Set request tenant
  G->>H: Allow storefront route
  H->>D: Tenant data query
  D->>P: Query constrained by store_id
  P-->>H: Current store rows
  H-->>C: Response
```

## Rules

- Send the publishable store key only in `X-Store-Key`.
- Derive tenant identity from `TenantContextService`; never accept a tenant ID from request input.
- Feature code accesses tenant tables only through `TenantDbService`: ambient `db` inside a request, `forStore(id)` for jobs and scripts.
- Every handler declares exactly one route scope. Storefront routes resolve a key; global routes do not require one; staff and platform routes stay closed until authentication is implemented.
- The global-model allowlist is `Store`, `AppMeta`, `User`, `Membership`, and `StaffSession`. `Membership` intentionally has `storeId` but remains global authorization data. Other tenant-owned models, including `Customer` and `CustomerSession`, must have `storeId` and are only exposed through the scoped facade.
- Do not use raw SQL or nested writes through the tenant facade. Write related rows separately. Relation includes are not tenant-filtered, so future cross-model relations need composite foreign keys.

## Add a store-owned table

- [ ] Add required `storeId`, an index, and per-store unique constraints.
- [ ] Add composite foreign keys `(store_id, id)` for relations between tenant-owned rows.
- [ ] Add a valid fixture factory in `apps/api/test/support/isolation-fixtures.ts`.
- [ ] Verify the model classification test and per-model isolation checks cover it.

## Customer authentication and tenancy

Customer access tokens carry a `storeId` claim that must match the store selected by the verified `X-Store-Key`. Customer session rows are store-owned and accessed through the ambient `TenantDbService`; protected requests check the session and active customer on each request before setting the authenticated customer context.

## Add a storefront route

- [ ] Add `@StorefrontRoute()` to exactly one handler scope.
- [ ] Add OpenAPI tags and documented request/response schemas.
- [ ] Add `METHOD /v1/path` to `apps/api/test/isolation/route-isolation-cases.ts`.
- [ ] Run `pnpm openapi:export` and commit the generated SDK OpenAPI document when it changes.

## Add an authenticated storefront route

- [ ] Declare `@StorefrontRoute()` and `@CustomerAuth()` on the handler.
- [ ] Register `METHOD /v1/path` with `auth: "customer"` in `apps/api/test/isolation/route-isolation-cases.ts`.
- [ ] Run `pnpm test:isolation`.
- [ ] Run `pnpm openapi:export`.

## Isolation coverage

- `tenant-db-isolation.e2e-spec.ts`: store-owned model reads and writes.
- `tenant-db-ambient.e2e-spec.ts`: ambient tenant context.
- `tenant-db-transaction.e2e-spec.ts`: scoped transaction behavior.
- `tenant-isolation-concurrency.e2e-spec.ts`: concurrent request context.
- `store-resolution.e2e-spec.ts`: key resolution and resolver cache.
- `isolation-harness-mutants.e2e-spec.ts`: proves the harness catches four broken clients.
- `route-registry.e2e-spec.ts`: storefront route coverage and stale registry entries.
- `store-confusion.e2e-spec.ts`: host, header, query, cookie, authorization, body, cache, and write attacks.
- `customer-route-confusion.e2e-spec.ts`: store confusion attacks against customer registration, session, password, and profile routes.
- `customer-credential-crossing.e2e-spec.ts`: cross-store access-token, refresh-token, login, logout, and customer-id checks.
- `customer-parallel-isolation.e2e-spec.ts`: parallel customer login, profile, and refresh isolation.
- `customer-log-isolation.e2e-spec.ts`: customer and store identity alignment and secret redaction in request logs.
- `customer-auth-mutants.e2e-spec.ts`: proves credential, revoked-session, session lookup, and customer-identity checks catch broken auth guards and session behavior.
- `log-isolation.e2e-spec.ts`: tenant slug and key separation in request logs.

## Known limits

- Relation includes are not filtered by the scoped client; composite foreign keys must protect relations between store-owned records.
- Nested writes are blocked so each related write passes through tenant checks independently.
- Resolver cache entries can delay store suspension or key revocation until the TTL expires. The cache is per API instance.

Phase 15 adds PostgreSQL Row-Level Security as a second lock beneath application-level tenant scoping.
