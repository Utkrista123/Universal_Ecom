# Demo runbook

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

Each demo store contains exactly 30 deterministic products. Store A remains fashion-themed and Store B remains electronics-and-home-themed. The seed adds missing catalog rows without changing existing products, slugs, SKUs or orders. It includes sale prices, equal-price variants, sold-out and untracked inventory, inactive variants, option-linked products, SEO metadata, attributes and weights. Every product has a slug row and a lowest active variant price. Variant option links use the sorted unique option-value IDs as `optionKey`. Running `pnpm db:seed` again is idempotent.

After seeding, use `/v1/storefront/categories` and `/v1/storefront/products` with the matching `X-Store-Key` to browse the catalog. `/v1/storefront/products/:slug` returns active variants and category breadcrumbs. Staff catalog routes under `/v1/staff/catalog` require `catalog.manage` and support categories, products, lifecycle changes, variants, stock, options and image URLs. Image uploads are not part of the local demo; seeded and API-created media use URLs.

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

The demo does not include online payment, tax engine, jobs, emails or COD payment capture.

## Merchant admin demo

Start the admin in another terminal after the API is running:

```bash
pnpm dev:admin # http://localhost:3002
```

Use the merchant accounts documented above: `owner-a@example.test`, `staff-a@example.test` or
`owner-b@example.test`, all with the same local demo password. Staff login and refresh are limited
to 5 requests per minute, so avoid repeatedly logging in and out during the demo.

The shortest end-to-end story is:

1. The shopper places a Cash on Delivery order on Store A at `http://localhost:3000`.
2. The Store A merchant opens `http://localhost:3002`, signs in, selects Store A and opens Orders.
3. The merchant opens the new order and moves it from `PENDING` to `PROCESSING`, then to `SHIPPED`.
4. The order timeline shows both fulfilment events. Payment remains `UNPAID`.
5. Sign in as the Store B owner and confirm that Store A's order is not visible; staff access is
   limited to the authenticated active store.

## Storefront demo

Start the API and local services first, then seed the demo data:

```bash
pnpm dev:services
pnpm db:migrate
pnpm db:seed
```

Run each storefront from the repository root in its own terminal. The scripts pass `--port` directly to Next and use separate build directories, so both can run at once:

```bash
pnpm dev:store-a # http://localhost:3000
pnpm dev:store-b # http://localhost:3001
```

To restore the demo orders and tracked inventory, use the development-only reset:

```bash
pnpm db:seed -- --reset-orders
```

### Browser walkthrough

1. Open Store A at `http://localhost:3000` and browse the home page and categories.
2. Open `/products`, try search, category, stock and rupee price filters, then move to the next page if available.
3. Open a product, select an available variant, choose a quantity and add it to the cart. Use the success message to open the cart.
4. Change a quantity or remove a line, then choose Checkout.
5. Enter contact and delivery details, confirm Cash on Delivery and place the order.
6. Review the confirmation page with the order number, copied lines, totals, address and live statuses.
7. Open Store B at `http://localhost:3001` and repeat the browse flow. Its theme, copy, image shape and layout direction are intentionally different, while its cart cookie is separate from Store A.

If the API is stopped, both storefronts show a readable “couldn’t load this store” error page rather than exposing an exception. Restart the API and use the page’s retry action.
