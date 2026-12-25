# Universal Ecom

Universal Ecom is a local multi-store commerce platform with a shared API and database, separate storefronts, and a merchant admin. Each store has its own products, customers, and orders.

## Quick start

Copy `.env.example` to `.env` first and fill in local values. Then run:

```sh
pnpm install
pnpm dev:services
pnpm db:seed
pnpm dev
```

The demo stores are available at `store-a.localhost` and `store-b.localhost`.

## Try the API with demo stores

These keys are fake local-only demo values from `apps/api/src/seed/seed.ts`:

```sh
curl http://localhost:4000/v1/store -H 'X-Store-Key: pk_demo_store_a_000000000000000000000000'
curl http://localhost:4000/v1/store -H 'X-Store-Key: pk_demo_store_b_000000000000000000000000'
```

Customer authentication examples use fake demo credentials and work only against a locally seeded database:

```sh
curl -X POST http://localhost:4000/v1/customer/auth/register \
  -H 'Content-Type: application/json' \
  -H 'X-Store-Key: pk_demo_store_a_000000000000000000000000' \
  -d '{"email":"new-customer@example.test","password":"Demo-Passphrase-729!","name":"New Customer"}'

curl -X POST http://localhost:4000/v1/customer/auth/login \
  -H 'Content-Type: application/json' \
  -H 'X-Store-Key: pk_demo_store_a_000000000000000000000000' \
  -d '{"email":"customer@example.test","password":"Demo-Password-1234"}'
```

The demo customer and password are fake and local only. Never reuse them elsewhere.

## Catalog API

Storefront catalog reads are available through `/v1/storefront/categories`, `/v1/storefront/products` and `/v1/storefront/products/:slug`. Product lists support category descendants, search, minimum/maximum prices, in-stock filtering, newest/price sorting and cursor pagination. Only active, non-archived products with active variants are public.

Merchant staff manage catalog data under `/v1/staff/catalog` with `catalog.manage` permission. The routes cover category trees and moves, products and lifecycle changes, variants and stock, options and option values, and image URLs with ordering. Slugs remain unique per store, SKUs remain unique per store, and archive is the product removal operation.

The demo seed contains 30 deterministic catalog products per store. Store A uses fashion categories and Store B uses electronics and home categories.

## Local services

| Service      | Port |
| ------------ | ---: |
| PostgreSQL   | 5433 |
| Redis        | 6379 |
| Mailpit SMTP | 1025 |
| Mailpit UI   | 8025 |

## Root scripts

- `pnpm dev` — run workspace apps in development mode.
- `pnpm build` — build workspace apps.
- `pnpm lint` — lint workspace packages.
- `pnpm typecheck` — type-check workspace packages.
- `pnpm test` — run workspace tests.
- `pnpm test:e2e` — run API end-to-end tests against the test database.
- `pnpm test:isolation` — run API tenant isolation tests.
- `pnpm db:migrate:test` — apply API migrations to the isolated `commerce_test` database once before running end-to-end tests.
- `pnpm format` — format supported files.
- `pnpm format:check` — check formatting.
- `pnpm dev:services` — start local services.
- `pnpm dev:services:stop` — stop local services.
- `pnpm dev:services:logs` — follow local service logs.
- `pnpm dev:services:reset` — remove local services and the database volume.

See the [project specification](docs/SPEC.md) for scope and architecture decisions.
See the [tenant isolation guide](docs/TENANCY.md) for tenancy rules and test coverage.
