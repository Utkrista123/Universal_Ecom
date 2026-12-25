# Project Spec: Multi-Store Commerce Platform

## 1. MVP goal (one sentence)

A customer can browse Store A, add products to a cart, and pay (cash on delivery or one online gateway), and the merchant sees and fulfils the order. Store B runs on a different frontend with different products, and neither store can ever see the other's data.

## 2. Current target

For now the platform runs **locally only** and is used for development and for demoing to the client. Staging and production deployment come after the client approves.

## 3. In scope (MVP)

- Multiple stores on one shared backend
- Per-store products, categories, variants, stock and images
- Customer accounts and guest checkout
- Cart and checkout
- Orders with statuses (payment status and fulfilment status kept separate)
- Cash on delivery, manual payment, and one online gateway (sandbox)
- Order emails (caught by Mailpit locally)
- Basic search
- Merchant admin dashboard
- Platform admin (me) can create and suspend stores
- Two storefront frontends with different branding

## 4. Out of scope (for now)

Do not build these yet, even if tempted:

- Discounts and coupons
- Product reviews
- Multi-warehouse inventory
- Multi-currency conversion
- Marketplace-style carts with several sellers
- Mobile apps
- Advanced analytics
- Subscriptions
- Tax engines

## 5. Architecture decisions

| Decision | Choice | Why |
| --- | --- | --- |
| Code organisation | One monorepo (pnpm workspaces + Turborepo) | Shared code and types between API, admin and storefronts |
| Backend style | NestJS modular monolith | One deployable app with clean internal modules; no microservice overhead |
| Store separation | One shared database; every store-owned table has `store_id`; Postgres Row-Level Security added later as a second lock | Cheapest to run, easy to add stores, protects against coding mistakes |
| Store resolution | Storefronts send a public store key; staff tokens carry store memberships | Simple, explicit, testable |
| Frontends | Typed SDK (generated from OpenAPI) + shared UI package, one Next.js app per store design | Same backend, different faces, no copy-pasted API code |
| Database access | Prisma | Readable schema, safe migrations |
| Money | Whole numbers in the smallest unit (paisa) plus a currency code per store | Avoids rounding bugs |
| Orders | Product name, price and tax are copied into the order line at purchase time | Old orders never change when a product changes |
| Payments | Provider "adapter" interface; cash on delivery first, then one gateway | Add or swap gateways without touching checkout |
| Background jobs | BullMQ on Redis | Slow work (emails, webhooks, images) happens outside the customer's request |
| Search | PostgreSQL full-text search behind an interface | Swap to Meilisearch or Typesense later without rewriting callers |
| Media storage | Local folder in development behind a storage interface; Cloudflare R2 (S3-compatible) later | Same code works for both |
| Email | Mailpit locally; transactional provider later | See emails without sending real ones |

### Phase 4 decisions

- A store is identified only by the publishable `X-Store-Key` header. Store keys are stored as SHA-256 hashes and can be revoked.
- New primary keys use UUID v7, and new tenancy table columns use snake_case names.
- Stores are suspended rather than deleted. `host` and `key_hash` are globally unique so the store resolver can find a store before a store context exists.
- `stores` is global. `store_domains`, `store_settings`, and `store_api_keys` are store-owned; only the store resolver may read these tables without a store filter.
- Every route declares exactly one scope: global, storefront, staff, or platform. Missing scopes are denied by default. Staff and platform scopes remain unauthorized until Phase 5.
`- The resolver reads only `X-Store-Key`, hashes keys with SHA-256, rejects invalid, unknown, or revoked keys, and checks store suspension. It does not cache key or store lookup results, so suspension and key revocation apply on the next request. Shared-invalidation caching may be introduced in Phase 11 when Redis-backed multi-instance throttling and cache infrastructure arrive.
- Storefront access errors use `STORE_KEY_REQUIRED`, `INVALID_STORE_KEY`, or `STORE_SUSPENDED` in the shared error shape.
- `GET /v1/store` returns the profile selected by the storefront key. The store resolver repository is the only feature-adjacent unscoped reader for store-owned data; database infrastructure, seed, and tests are the other explicit raw-client locations.
- Feature code uses `TenantDbService`: ambient `db` reads the current store from `TenantContextService`, and `forStore(id)` binds a validated store UUID for jobs, scripts, and tests. Its scoped Prisma client adds the store filter to reads and writes, stamps the store ID on creates, rejects mismatches, and denies unknown operations.
- `Store`, `AppMeta`, `User`, `Membership`, `StaffSession`, and `AuditLog` are global models and are never exposed by the tenant-scoped facade. `Membership` and `AuditLog` have an explicit `storeId` exception in the registry. A runtime model classification check and unit test fail when a model is neither in this allowlist nor has a `storeId` scalar field.
- Global staff identity and authorization models (`User`, `Membership`, `StaffSession`) and the `Store` status projection are accessed by staff feature code only through the narrow `StaffIdentityRepository` in database infrastructure. Do not inject or expose a general global Prisma client to feature modules; only its login lookup may select `passwordHash`.
- Tenant-scoped writes do not support nested writes or the `store` relation input; write each model separately. Relation includes are not filtered, so future relations between store-owned rows must use composite foreign keys `(store_id, id)` to ensure both rows belong to the same store.
- Every store-owned model must have a valid fixture factory in the tenant isolation test harness. The store resolver repository is the only feature-adjacent exception that may read store-owned data without a tenant filter; PrismaService remains available to database infrastructure, seed, and tests. Row-Level Security in Phase 15 is the second lock.

#### Isolation guarantees

See the [tenant isolation developer guide](TENANCY.md) for the request flow, enforcement rules, coverage, and known limits.

#### Phase 4 done when

- [x] Stores are seeded with unique keys and domains.
- [x] Storefront resolution uses only the store key.
- [x] Every route declares exactly one scope.
- [x] The scoped database client is enforced by lint.
- [x] The model classification test covers every Prisma model.
- [ ] Isolation, attack-matrix, mutation, and log suites are green.
- [x] CI has a dedicated tenant isolation gate.

### Phase 5 decisions

- Customers belong to one store and use a store-local email namespace. Staff `User` records are global; `Membership` links a user to a store and role while remaining global authorization data. `StaffSession` is global, and `CustomerSession` is store-owned with a composite `(store_id, customer_id)` reference.
- Store roles are OWNER, ADMIN, and STAFF. Platform administration is a flag on the global user. Staff access tokens are minted for one active store and role, or for the platform with no store or role.
- Passwords use Argon2id. Access tokens use HS256 with separate customer/staff secrets and audiences. Refresh tokens are one-time, stored as HMAC hashes, rotated on use, and reuse revokes the token family.
- The API uses bearer tokens only; it does not use auth cookies. Email verification, password reset, and staff invitations are deferred until the email phase.
- Seeded demo accounts are fake and for local development only.

### Phase 5b decisions

- Customers register, sign in, refresh, log out, and change passwords under `/v1/customer/auth`; their profile is read and updated under `/v1/customer/me`.
- Customer access tokens are 15-minute bearer JWTs scoped to one store and checked against a live customer session on every protected request. Refresh tokens are one-time HMAC-hashed values stored in store-owned `CustomerSession` rows and rotated within a family.
- The customer guard does not compare the session's `expiresAt`; the access JWT expiry bounds access, intentionally.
- A refresh reused within a fixed 10-second grace window receives the generic invalid-refresh response without revoking the family, which permits a parallel request that lost the rotation race to fail safely. Reuse after that window revokes the family.
- Login lockout counts failed attempts and locks after the configured threshold for a configured duration. This reduces password guessing but can let an attacker temporarily lock a known account.
- Registration returns a distinct duplicate-email response within a store. This intentionally reveals whether that email already has an account in that store.
- Customer authentication uses bearer headers only, with no cookies. Email verification and password reset are deferred until the email phase.
- Protected requests perform a store-scoped session and customer lookup every time; session status is not cached so revocation takes effect immediately.
- Customer password change revokes every other active refresh-token family for that customer and preserves the family used to authenticate the change. The current family remains usable.
- Family refresh and revocation operations serialize with a PostgreSQL transaction-scoped advisory lock per customer or staff family, acquired before family writes. Logout-all locks the existing families it finds; a login that creates a new family concurrently with logout-all is outside this guarantee.
- A login that verified the old password and inserts a new family concurrently with customer password change can finish after the change; this is outside the family-lock guarantee. Backlog: add a customer credentials version captured during password verification and checked when the login inserts its session family, so a credential change invalidates an in-flight login.
- Backlog: set a short transaction-local `lock_timeout` for family locks and map PostgreSQL lock-timeout errors to a generic `503 SERVICE_UNAVAILABLE` response.
- When customer account disabling is implemented, the disable operation must revoke all customer sessions in the same transaction. Re-enabling the account must not make old access or refresh tokens usable; add account disable/enable with session revocation to the backlog.
- Customer refresh-token families have no absolute lifetime; each successful rotation renews expiry by `REFRESH_TOKEN_TTL_DAYS`. This is a known security and session-policy gap; add a backlog item to decide and implement an absolute family lifetime.
- Customer isolation tests verify that access and refresh credentials cannot cross store keys, and that customer routes cannot read or modify another store's accounts or sessions.
- Customer cross-store protection has three independent checks: the customer guard compares token `storeId` with the resolved store, the tenant client scopes `CustomerSession` reads by `storeId`, and the tenant client scopes `Customer` reads by `storeId`.
- Parallel request and log tests verify that each customer response and request log remains associated with its resolved store and authenticated customer, without exposing credentials or password hashes.
- Error-log credential scrubbing is best effort and masks credential-shaped text and database URL passwords. Prisma error messages and stacks are never logged raw; Prisma errors are logged by class, Prisma code, and model, using `unknown` when Prisma supplies no code or model.

### Phase 5c decisions: staff authentication and permissions

- Staff authentication routes are `/v1/staff/auth/login`, `/refresh`, `/logout`, `/switch-store`, and `/me`. Login, refresh, and logout are global routes. Switch-store and me are staff routes that explicitly allow a session with no active store. `GET /v1/staff/example` is a temporary, permission-protected demonstration route and must be removed when real catalog routes arrive in Phase 6.
- Staff access tokens use `JWT_ACCESS_SECRET_STAFF`, HS256, issuer `universal-ecom-api`, audience `staff`, and the shared configured 15-minute access-token lifetime with five seconds of clock tolerance. Their only claims are `iss`, `aud`, `sub`, `sid`, `storeId`, `role`, `platform`, `jti`, `iat`, and `exp`; there is no `typ` claim. Customer tokens use their own audience and secret.
- A non-platform staff token may have both `storeId` and `role` null or both populated. A platform token always has `role: null`; `storeId` may be null or populated. The schema enforces these invariants at signing and verification. The null-store rule is deliberately relaxed from the earlier 5a design so any staff user can hold an unscoped session while selecting or leaving a store.
- The global guard order is `ThrottlerGuard`, `RouteScopeGuard`, `CustomerAuthGuard`, `StaffAuthGuard`, then `PermissionGuard`. Customer auth skips staff routes and staff auth skips storefront routes. Staff requests ignore `X-Store-Key` and derive tenancy only from the staff session's active store.
- On every staff request, `StaffAuthGuard` loads a single live authorization snapshot containing the user, staff session, membership for the active store, and store status. It rejects missing, revoked, or expired sessions; disabled users; mismatched token/session user, session id, or active store; and missing membership for ordinary staff. Role and platform status come from the database, so role changes and platform-admin demotion apply on the next request. Lockout (`lockedUntil`) blocks new login attempts only and does not invalidate an existing session. Routes opting into `allowNoActiveStore` skip membership and active-store status checks and do not establish store context, allowing staff to inspect or change their current selection.
- Store roles and permissions are: OWNER and ADMIN have `store.settings_payments`, `staff.manage`, `catalog.manage`, `orders.fulfil`, and `orders.refund`; STAFF has `catalog.manage` and `orders.fulfil`. Platform admins receive every store permission except `store.create_suspend`; that permission is reserved for platform-scoped store administration. Every staff route must declare a permission or a named auth-route opt-out, and the permission guard denies missing metadata by default.
- Staff login uses generic `INVALID_CREDENTIALS` responses for unknown email, bad password, disabled user, and locked user, and performs dummy Argon2 verification for unknown, disabled, and locked accounts. Only active users accrue failed attempts. The database increment is conditional and atomic; at each configured threshold it locks for a duration that doubles from the base duration and caps at 15 minutes. Successful login resets the count and lock and updates `lastLoginAt`. Existing sessions are unaffected by login lockout.
- Staff refresh tokens are random, HMAC-hashed in global `StaffSession` rows, rotated once within their family, and expire according to `REFRESH_TOKEN_TTL_DAYS`. Reuse in the shared 10-second grace window returns `INVALID_REFRESH_TOKEN` without family revocation; later reuse revokes the family. Refresh rechecks current store membership or platform status and store activity; if access is no longer valid, the replacement has no active store. Logout accepts only a refresh token, returns 204, and treats malformed or unknown tokens as a no-op while revoking a known token family.
- Staff refresh rejects disabled or deleted users with the generic `401 INVALID_REFRESH_TOKEN` response. Staff password change is not implemented; add staff password change and its session-revocation policy to the authentication backlog.
- When staff account disabling is implemented, the disable operation must revoke all staff sessions in the same transaction. Re-enabling the account must not make old access or refresh tokens usable; add account disable/enable with session revocation to the backlog.
- `StaffSession.userId` uses a restrictive foreign key, so a staff user cannot be deleted while sessions remain. User deletion must remove sessions first; a refresh token from that deleted account then resolves as an unknown token and receives the generic invalid-refresh response.
- Login and refresh use separate staff throttler buckets from customer throttles and from each other. Login keys combine normalized request IP with SHA-256 of trimmed, lowercased email; malformed emails use an IP plus `invalid` bucket. Refresh keys use IP only. Other staff auth routes have their own staff throttle group. Defaults are five requests per 60 seconds, with validated configuration read by throttler callbacks.
- The staff throttler currently uses in-memory counters, which are not shared across API instances; move to a shared store in Phase 11. `app.setup.ts` does not configure Express `trust proxy`; production also does not configure Prisma/PostgreSQL connection-pool sizing. Review proxy trust and pool sizing before deployment in Phase 16. Customer auth retains its existing `process.env` throttle callback pattern; staff throttling reads validated config instead.
- Staff change-password is not part of Phase 5c. Structured platform-admin store access logging remains per request. A `PLATFORM_ADMIN_STORE_ACCESS` audit row is additionally written on successful switch-store when access comes from platform status and the user has no membership in that store.
- Verification status: staff E2E suites are run against the isolated `_test` database. The final parallel failed-login and immediate logout-revocation checks are listed in the Phase 5c verification matrix; run them with the targeted E2E commands before treating those two added cases as database-verified.

### Phase 5d decisions: platform administration and audit

- Platform routes are under `/v1/platform`, use `@PlatformRoute()` and a live `PlatformAuthGuard`, require explicit platform permissions, ignore `X-Store-Key`, and do not establish a tenant context. Live staff session, token, active-store and user checks are shared with `StaffAuthGuard`; platform status is read from the live user row.
- If a platform flag is removed from a store-scoped session without membership, a staff route rejects it with `401 INVALID_ACCESS_TOKEN`; a platform route returns `403 FORBIDDEN` because the session remains authentic but has lost platform privilege.
- Platform permissions are separate from store roles: `platform.stores.read`, `platform.domains.manage`, `platform.keys.manage`, and `platform.audit.read`. Store roles receive none of them. `store.create_suspend` remains platform-route-only.
- `StoreAdminGlobalService` is the only platform feature boundary for global and cross-tenant store/domain/key/audit operations. Each mutation writes exactly one audit row in the same transaction. Switch-store session update and platform access audit also commit in one transaction.
- `AuditLog` is global, append-only, and has nullable `store_id` as an explicit registry exception. `actor_user_id` has no FK to retain historical audit entries. Database triggers reject updates and deletes. Metadata is typed and allowlisted per action; key audit records retain only the prefix.
- Store resolver key and store lookups are uncached. Store suspension and API-key revocation take effect on the next request. Phase 11 may add shared invalidation if caching is needed across API instances.
- When logout races refresh, once both requests settle, no session in that family is active and any access token returned by refresh is invalid.
- When customer password change races refresh, once both requests settle, no family other than the family used to authenticate the change has an active session.
- Store-domain removal does not affect the current store resolver, which resolves requests from `X-Store-Key`. CORS is configured from global storefront and admin origins, not per-store domains. Add a per-store domain-removal CORS test if CORS becomes store-domain-aware.
- Platform throttles use IP-only counters because throttling runs before staff authentication. Read and write limits have separate names, configuration and buckets from customer and staff limits. Counters remain in-memory until Phase 11.
- Store setup allowlists currencies `NPR`, `USD`, `INR`, `EUR`, `GBP`; locales `en`, `ne`; and time zones `Asia/Kathmandu`, `Asia/Kolkata`, `Asia/Dubai`, `Europe/London`, `Europe/Paris`, `America/New_York`, `America/Los_Angeles`, `UTC`. Slugs are immutable after creation and reject reserved platform paths.
- Platform e2e tests create unique throwaway stores and retain any store referenced by audit rows. The audit append-only trigger remains enabled.

### Phase 6 decisions: product catalog

- Catalog records are tenant-owned: categories, products, product slug history, product images, variants, inventory levels, product options and option values all use required `store_id` fields and composite tenancy relationships where Prisma relations cross catalog boundaries.
- Categories form a per-store parent tree with unique slugs and ordered positions. Product and variant titles, descriptions, SEO fields and JSON attributes follow the catalog DTO limits.
- Product slugs and variant SKUs are unique per store, not globally. A product title change does not change its slug; an explicit slug update creates slug-history protection and a public detail redirect for the old slug. Draft and archived products are not storefront-visible.
- Products support DRAFT, ACTIVE and ARCHIVED lifecycle states. Archive is the removal operation. Publishing requires at least one active variant. Unpublish and archive do not delete catalog records.
- Variants store whole-paisa prices and optional compare-at prices, weight, tracking status and up to 100 variants per product. `compareAtAmount` is never below `priceAmount`. Inventory tracks quantity, low-stock threshold and allow-backorder; backorders remain ignored by catalog and checkout behavior.
- Variants may select complete combinations of one value per product option. A product may have at most three options and an option may have at most 50 values. Option and option-key updates keep duplicate combinations and cross-product selections rejected.
- Public reads use `/v1/storefront/categories`, `/v1/storefront/products` and `/v1/storefront/products/:slug`. Lists support category descendants, search, price bounds, in-stock filtering, newest/price sorting and signed cursor pagination capped at 50 rows. The detail route exposes active variants and category breadcrumbs but no tenant or inventory fields.
- Staff catalog routes use `/v1/staff/catalog` and `catalog.manage`, covering categories, products, lifecycle actions, variants, stock, options, option values and image URL management. Image URL upload is not a file-upload phase; the MVP stores image URLs and position/alt text.
- Money remains an integer amount plus the store currency. Demo seed data contains at least 30 deterministic products per Store A and Store B, with equal prices, sales, inactive/sold-out/untracked variants, options, SEO fields, attributes and weights.
- Catalog list indexes include tenant and status/timestamp/price/ID paths, category, product, variant SKU and slug-history indexes. The live catalog query-plan spec captures Prisma 7 query events, runs `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` only on captured SELECT statements and rejects full product/variant scans or unbounded relation rows.

### Phase 5e verification: authentication, tenant isolation, and logs

- Final API E2E run: 1,640 tests passed. The auth and tenant suites cover customer and staff refresh behavior, live authorization state, cross-store access, query/cookie credential confusion, error responses, request logs, and the test-only support routes.
- Stage 4 mutation run: mutants 01–10 and 12 were detected by their named tests; mutant 11 was an expected survivor because the tenant-scoped `Customer.findUnique` remains the final cross-store check after the guard equality and session-read filter are removed. All 12 outcomes matched their declarations.
- Refresh-family concurrency: four HTTP concurrency cells ran 20 rounds each. The test-app in-flight request peak was 10, the adapter pool maximum was 10, and the observed test-database connection peak was 13, including the dedicated sampler connection. Deterministic family-race tests passed 10/10 runs.
- Production fixes found during verification: the family-scoped transaction lock closes refresh/logout and related family-revocation races; request logging strips query strings; staff refresh rejects disabled or deleted users with the generic refresh error; and error logging masks credential-shaped text, masks database URL passwords, and omits raw Prisma messages and stacks. Each fix was introduced with a failing regression test and then verified green; race, staff-refresh, and log details are in the [Phase 5e Stage 4 report](PHASE5E-STAGE4-REPORT.md).
- Error scrubbing is best effort. Application logs do not record full request bodies or raw Prisma error messages/stacks. The protection does not cover external access logs, process crash output, or error-tracking systems until those destinations receive their own redaction configuration.
- Known gaps and backlog: customer refresh families have no absolute lifetime; staff password change has no route or revocation policy; future customer/staff account-disable operations must revoke all sessions transactionally and re-enable must not revive old tokens; a login already verifying the old password can insert a new family after password change (backlog: check a credentials version at family insertion); family lock waits have no short transaction-local `lock_timeout` mapping to generic `503 SERVICE_UNAVAILABLE`; store-domain removal does not affect CORS because origins are global rather than per-store; and production Prisma/PostgreSQL pool sizing remains unconfigured. Staff and platform throttles also remain process-local until the shared-store work in Phase 11.
- Phase 16 review items: configure and capacity-test production pool sizing; inspect stdout, stderr, and crash output for secret leakage; redact CDN, proxy, and host access logs; configure Sentry `beforeSend` to scrub request data and error text; and validate rolling deployments with strict rejection of unknown token claims so issuer versions remain compatible.

### Phase 8 decisions

Phase 8a establishes the schema and seed settings. Cart operations come in 8b, checkout in 8c and order management in 8d.

- Cart status is `ACTIVE`, `CONVERTED` or `EXPIRED`. Cart items are temporary and may be deleted. A cart can produce at most one order.
- Each store has one OrderCounter starting at 1000. Allocate 1001 for the first order. Seeding must preserve any existing number.
- CheckoutIdempotency reserves a hashed key per store. Its order ID can be null while checkout creates the order in the same transaction. Record a request hash to detect conflicting retries.
- Orders preserve contact details and a typed shipping address. Immutable order items copy product and variant titles, SKU, optional image URL, unit price, quantity and tax. The optional variant link is for traceability only. Currency comes from the order.
- Line totals are pre-tax. `lineTotalAmount` equals unit price times quantity. In 8c the service must verify that order tax equals the sum of separate line taxes. The database checks that the order total equals subtotal plus shipping plus tax and caps it at 2,000,000,000 paisa. Demo tax is zero.
- Checkout treats variants with `trackStock = false` as always in stock and skips their decrement. For tracked variants, atomically decrement only when quantity on hand covers the requested quantity inside the order transaction. No backorders at checkout.
- StoreSettings defaults to zero flat shipping, no free-shipping threshold and COD disabled. Demo stores enable COD and charge 15,000 paisa. Store A offers free shipping over 500,000 paisa. Store B has no threshold.
- The only payment method is `CASH_ON_DELIVERY`. Payment status can be `UNPAID`, `PAID` or `REFUNDED`. COD orders start `UNPAID` and `PENDING`. Phase 8 has no mark-as-paid action. Fulfilment never changes payment status.
- The 8d state machine allows only `PENDING → PROCESSING`, `PENDING → CANCELLED`, `PROCESSING → SHIPPED`, `PROCESSING → CANCELLED` and `SHIPPED → DELIVERED`. Both `DELIVERED` and `CANCELLED` are final. Only cancelled orders have a cancellation timestamp.
- Append-only OrderEvent history records `PLACED` and `STATUS_CHANGED` with a `CUSTOMER`, `STAFF` or `SYSTEM` actor.

### Phase 8c COD placement

- `POST /v1/checkout/orders` uses the store key, cart token, optional verified customer and a required Idempotency-Key. Only verified auth establishes customer identity. Guest orders never acquire an account by email.
- Resolve the owned cart including converted carts before checking the per-store SHA-256 key digest. Compare cart, customer and SHA-256 of normalized, recursively key-sorted JSON containing cart ID and body. Mismatch returns 409. A committed incomplete claim returns 503. A converted cart can replay after expiry, but a new key gets 409 before placement. Expired active carts get 404.
- In one READ COMMITTED transaction, lock in this order: insert claim, conditionally convert the active unexpired cart, validate sorted lines and catalog data, check COD and totals, conditionally decrement tracked stock by ascending variant ID, increment the store counter, write order, copied lines and PLACED event, complete the claim. Roll back on any failure. Resolve unique races outside the aborted transaction.
- First success returns 201. Matching retries return 200 with `Idempotent-Replayed: true`. Receipts always show initial UNPAID and PENDING. Phase 8d read routes show live statuses.
- Configure a separate random `ORDER_CONFIRMATION_SECRET` of at least 32 characters. The token is base64url HMAC-SHA256 over `order-confirmation:<storeId>:<orderId>`. Verify in constant time and never store or log it. Rotation invalidates prior tokens and changes replay tokens.

### Phase 8d order reads and fulfilment

- Customer routes are `GET /v1/customer/orders` and `GET /v1/customer/orders/:orderId`. They require the store key and customer authentication, and match the authenticated customer ID, never contact email. Unknown and other-owned orders both return `404 ORDER_NOT_FOUND`. Guest orders do not appear in customer lists.
- `GET /v1/checkout/orders/:orderId` requires `X-Store-Key` and `X-Order-Token`, the confirmation token from placement. Load the tenant-scoped order before verifying the token with the existing constant-time helper. Missing/wrong tokens and unknown orders all return `404 ORDER_NOT_FOUND`. The route allows 60 requests per minute. Tokens must never travel in URLs or logs.
- Staff routes are `GET /v1/staff/orders`, `GET /v1/staff/orders/:orderId` and `PATCH /v1/staff/orders/:orderId/fulfilment`. All require `orders.fulfil`, already held by OWNER, ADMIN, STAFF and platform admins with an active store. Staff tenancy comes from the authenticated session. Customer reads and staff routes retain the existing default throttles.
- All new routes send `Cache-Control: no-store` and vary on `X-Store-Key`, `X-Order-Token` and `Authorization`, including error responses. CORS allows `X-Order-Token` and request logging redacts it.
- Reads reuse copied order items and the 8c order mapper with live payment and fulfilment statuses. Only placement and its idempotent replay remain frozen at initial `UNPAID/PENDING`. No read response returns store ID, cart ID, idempotency data, confirmation token, actor IDs or exact stock. Guest detail has no event timeline. Customer history contains only `toFulfilmentStatus` and `createdAt`. Staff history includes type, from/to status, actor type, note and timestamp. Events sort by `createdAt ASC, id ASC`.
- List summaries contain ID, order number, placed timestamp, both statuses, total Money and `itemCount`, the sum of all line quantities (total units). Staff summaries additionally contain contact name and email. Lists default to 20 rows and cap at 50. Staff filters are fulfilment status, payment status and trimmed `q` (max 254 characters). Digits match an exact order number; an out-of-range number matches nothing. Other text matches a lowercased contact-email prefix.
- Lists sort by `createdAt DESC, id ASC`, matching the existing index. Use the tenant-bound Prisma `storeId_id` cursor with `id != cursorId` and `take: limit + 1`. Exclude the anchor by ID rather than using `skip: 1`, so a status change that removes the anchor from the filtered result does not skip another row. Its database comparison implements `createdAt < c OR (createdAt = c AND id > cursorId)`, preserving the original microseconds in `TIMESTAMPTZ(6)` rather than comparing a JavaScript-truncated timestamp. Orders are never hard-deleted, so cursor anchors remain available.
- Opaque cursors contain the timestamp and ID and are signed with `ORDER_CONFIRMATION_SECRET` under the separate `order-cursor` domain. They are bound to the store and customer, or to the staff audience and filters. Malformed, edited or wrong-scope cursors return `400 INVALID_CURSOR`; secret rotation invalidates cursors as well as confirmation tokens. No new environment variable is needed.
- `order-state-machine.ts` is the only fulfilment transition policy. It allows PENDING to PROCESSING/CANCELLED, PROCESSING to SHIPPED/CANCELLED, and SHIPPED to DELIVERED. DELIVERED and CANCELLED are final; same-state requests are invalid. PATCH accepts only `{status, note?}`, with note at most 500 characters. No payment actions are added.
- Status changes use a tenant-scoped interactive READ COMMITTED transaction (5-second acquisition wait, 15-second transaction timeout). Read the order, validate the transition, then conditionally update by ID and the old fulfilment status. Only cancellation sets `cancelledAt`. A conditional update count other than one returns `409 ORDER_STATE_CHANGED` before any restock.
- On successful cancellation, CatalogPurchasingService aggregates order-line quantities per variant, skips null links and currently untracked variants, sorts ascending variant ID and atomically increments each tracked inventory row once. Then write one STAFF STATUS_CHANGED event with the user ID from AuthContextService and return staff detail inside the transaction. Any failure rolls back status, all increments and the event. A missing inventory row for a tracked variant returns `503 RESTOCK_FAILED` and logs at error level with only orderId and variantId as business fields, never personal data.
- Concurrent cancels restock once. A loser that read the original status receives `ORDER_STATE_CHANGED`; a request that first reads the committed CANCELLED state receives `409 INVALID_ORDER_TRANSITION`. Both prevent further increments or events.
- Known limitation: cancellation re-checks the variant's CURRENT `trackStock` flag, because purchase-time stock tracking is not snapshotted. A flag change between purchase and cancellation can change whether it is restocked. Null variant links are skipped.
- Verification: lint, typecheck, build, OpenAPI export and pure specs can run without Postgres. Live checks remain for the new order isolation suite, the expanded auth/throttle/route inventories, microsecond and equal-timestamp pagination, concurrent cancellation, missing-inventory rollback, history ordering, CORS and log redaction. No new model fixtures, migrations or seed data are needed for 8d.

### Phase 8e demo and safety verification

- The development seed creates five orders per demo store only when that store has zero orders. It covers PENDING, PROCESSING, SHIPPED, DELIVERED and CANCELLED, uses converted carts, copied item snapshots, valid event paths, per-store order numbers starting at 1001, and decrements tracked inventory for non-cancelled orders. `pnpm db:seed -- --reset-orders` deletes only demo-store checkout rows in foreign-key order, resets counters and restores catalog stock before reseeding. It is refused in production.
- The Phase 8e e2e inventory covers the Tier 1 checkout races, rollback, idempotency, store-local keys, server pricing, snapshots, COD settings, stock tracking, ownership, guest receipts and cancellation. Tier 2 restock-failure, pagination-mutation and log-hygiene cells remain deferred and are listed in the report; cart-edit versus checkout is included in the focused file. Run it with `pnpm --filter @repo/api test:e2e -- test/phase8e-order-safety.e2e-spec.ts` after services and `pnpm db:migrate:test` are available.
- Phase 8 is complete for the local demo. Known gaps remain: guest-cart merge, cart-expiry cleanup jobs, unpaid-order expiry, a mark-COD-paid policy, the cancellation `trackStock` snapshot limitation, and cursor invalidation when `ORDER_CONFIRMATION_SECRET` rotates.

## 6. Data model (entities and relationships)

Global tables (no `store_id`): Store, User (staff and admins), Membership (user + store + role), AppMeta (a tiny key-value table for system flags).

Implemented store-owned tables (every one has a required `store_id`): StoreDomain, StoreSettings, StoreApiKey, Customer, CustomerSession, Category, Product, ProductImage, Variant, InventoryLevel, Cart, CartItem, Order, OrderItem, OrderEvent, OrderCounter and CheckoutIdempotency. Catalog has no ProductOption or OptionValue tables; images use ProductImage. Planned store-owned areas not implemented yet include Address, Payment, Shipment, ShippingRate, TaxRate, PaymentMethodConfig, WebhookEvent, and EmailLog. `AuditLog` is global with nullable `store_id`.

Key relationships:

- A Store has many Domains, many Customers, many Products and many Orders.
- A User can belong to many Stores through Memberships (roles: owner, admin, staff).
- A Product has many Variants (the actual sellable items), and a Variant has an InventoryLevel.
- A Cart has many CartItems that point to Variants.
- An Order has many OrderItems (copied data, not live links), many OrderEvents (status history) and Payments.

## 7. Rules for every table and query

1. Every store-owned table has a required `store_id` with a foreign key and an index.
2. Uniqueness is always per store. Examples: product slug + `store_id`, SKU + `store_id`, customer email + `store_id`.
3. Never trust a `store_id` sent in a request body or URL. Always derive it from the verified store key or token.
4. Raw SQL on a store-owned table must include the `store_id` condition and a comment explaining why raw SQL was needed.
5. Cache keys always start with the store: `store:{id}:area:details`.
6. Background jobs always carry the store ID in their payload and restore the store context before touching data.
7. File paths in storage always start with `stores/{storeId}/`.
8. Every new API route is added to the cross-store isolation test list.

## 8. Roles and permissions

| Action | Owner | Admin | Staff | Platform admin |
| --- | --- | --- | --- | --- |
| Create or suspend stores | No | No | No | Yes |
| Manage store settings and payments | Yes | Yes | No | Yes (logged) |
| Manage staff and roles | Yes | Yes | No | Yes (logged) |
| Manage products and inventory | Yes | Yes | Yes | Yes (logged) |
| View and fulfil orders | Yes | Yes | Yes | Yes (logged) |
| Issue refunds | Yes | Yes | No | Yes (logged) |

Customers and staff are separate kinds of users, with separate login routes and separate tokens.

## 9. Names and settings

- Project name: [name]
- GitHub account or organisation: [name]
- Platform domain (for later): [e.g. shops.yourdomain.com]
- Local store hosts: `store-a.localhost` and `store-b.localhost`
- API versioning: all routes start with `/v1`
- Ports: Postgres 5433, Redis 6379, Mailpit SMTP 1025, Mailpit web UI 8025

## 10. MVP definition of done

- A customer can browse Store A, add to cart and place an order using only the API and the storefront.
- A merchant can log in, see that order and move it through its statuses.
- Store B has different branding and different products on a different frontend.
- An automated test proves Store A cannot read or change Store B's data.
- The whole project starts from a fresh clone with three commands: `pnpm install`, `pnpm dev:services`, `pnpm dev`.
- (Later, before launch) Production has backups, error tracking and a tested restore.

## 11. Parked ideas (for later)

Write anything you are tempted to build early here instead of building it:

- [idea]
