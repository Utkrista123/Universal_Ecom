# Pre-frontend demo runbook

This is the API-only demo for Phase 8. Start local services, migrate the local database, then seed the two demo stores:

```bash
pnpm dev:services
pnpm db:migrate
pnpm db:seed
```

To replace only the demo orders and restore their catalog stock, use the development-only reset flag. The reset deletes checkout idempotency rows, order events, copied order items, orders, cart items and carts for `store-a` and `store-b`, resets each counter to 1000, restores catalog inventory, then recreates five orders per store:

```bash
pnpm db:seed -- --reset-orders
```

The command is refused in production and never touches non-demo stores. Reseeding without the flag leaves an existing store's orders unchanged.

The demo store keys are the values exported by `apps/api/src/seed/seed.ts`:

```text
store-a: pk_demo_store_a_000000000000000000000000
store-b: pk_demo_store_b_000000000000000000000000
```

Demo customer login is `customer@example.test` with password `Demo-Password-1234`; use the Store A or Store B key for the matching customer account. Merchant accounts include `owner-a@example.test`, `staff-a@example.test` and `owner-b@example.test` with the same local password. These are fake development credentials.

Show the flow in this order:

1. Browse `GET /v1/storefront/products` with `X-Store-Key`.
2. Create a cart with `POST /v1/cart`, save its returned `cartToken`, then add a catalog `variantId` with `POST /v1/cart/items`.
3. Read `GET /v1/cart`. Store A demonstrates free shipping at the seeded threshold; below it, the flat shipping rate is included.
4. Place COD with `POST /v1/checkout/orders`, sending `X-Store-Key`, `X-Cart-Token`, an `Idempotency-Key` and the contact/address body. The server calculates prices and totals.
5. Repeat the same request to show a `200` idempotent replay and `Idempotent-Replayed: true`.
6. Open `GET /v1/checkout/orders/:orderId` with `X-Order-Token` from the placement response. It shows live statuses but never returns the token.
7. Log in as a merchant, call `GET /v1/staff/orders`, open the detail route and move the order through `PROCESSING`, `SHIPPED` and `DELIVERED` with `PATCH /v1/staff/orders/:orderId/fulfilment`.
8. Use the seeded `CANCELLED` order to show the cancellation event and restored tracked stock. Payment remains `UNPAID`; fulfilment never changes payment.

The demo does not include a frontend, online payment, tax engine, jobs, emails or COD payment capture.
