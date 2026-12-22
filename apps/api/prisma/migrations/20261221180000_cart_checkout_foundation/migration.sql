CREATE TYPE "cart_status" AS ENUM ('ACTIVE', 'CONVERTED', 'EXPIRED');
CREATE TYPE "payment_method" AS ENUM ('CASH_ON_DELIVERY');
CREATE TYPE "payment_status" AS ENUM ('UNPAID', 'PAID', 'REFUNDED');
CREATE TYPE "fulfilment_status" AS ENUM ('PENDING', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED');
CREATE TYPE "order_event_type" AS ENUM ('PLACED', 'STATUS_CHANGED');
CREATE TYPE "order_actor_type" AS ENUM ('CUSTOMER', 'STAFF', 'SYSTEM');
ALTER TABLE "store_settings" ADD COLUMN "cash_on_delivery_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "flat_shipping_amount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "free_shipping_threshold" INTEGER;

CREATE TABLE "carts" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "customer_id" UUID,
    "token_hash" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "cart_status" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "converted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cart_items" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "cart_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_number" INTEGER NOT NULL,
    "cart_id" UUID NOT NULL,
    "customer_id" UUID,
    "contact_email" TEXT NOT NULL,
    "contact_name" TEXT NOT NULL,
    "contact_phone" TEXT NOT NULL,
    "shipping_address_line1" TEXT NOT NULL,
    "shipping_address_line2" TEXT,
    "shipping_city" TEXT NOT NULL,
    "shipping_district" TEXT,
    "shipping_province" TEXT,
    "shipping_postal_code" TEXT,
    "shipping_country_code" TEXT NOT NULL,
    "payment_method" "payment_method" NOT NULL DEFAULT 'CASH_ON_DELIVERY',
    "payment_status" "payment_status" NOT NULL DEFAULT 'UNPAID',
    "fulfilment_status" "fulfilment_status" NOT NULL DEFAULT 'PENDING',
    "currency" TEXT NOT NULL,
    "subtotal_amount" INTEGER NOT NULL,
    "shipping_amount" INTEGER NOT NULL,
    "tax_amount" INTEGER NOT NULL DEFAULT 0,
    "total_amount" INTEGER NOT NULL,
    "customer_note" TEXT,
    "placed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "variant_id" UUID,
    "product_title" TEXT NOT NULL,
    "variant_title" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "image_url" TEXT,
    "unit_price_amount" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "line_total_amount" INTEGER NOT NULL,
    "tax_amount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "order_events" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "type" "order_event_type" NOT NULL,
    "from_fulfilment_status" "fulfilment_status",
    "to_fulfilment_status" "fulfilment_status",
    "actor_type" "order_actor_type" NOT NULL,
    "actor_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "order_counters" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "last_number" INTEGER NOT NULL DEFAULT 1000,

    CONSTRAINT "order_counters_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "checkout_idempotency" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "key_hash" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "cart_id" UUID NOT NULL,
    "customer_id" UUID,
    "order_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "checkout_idempotency_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "carts_store_id_idx" ON "carts"("store_id");
CREATE INDEX "carts_store_id_customer_id_idx" ON "carts"("store_id", "customer_id");
CREATE INDEX "carts_store_id_status_expires_at_idx" ON "carts"("store_id", "status", "expires_at");
CREATE UNIQUE INDEX "carts_store_id_id_key" ON "carts"("store_id", "id");
CREATE UNIQUE INDEX "carts_store_id_token_hash_key" ON "carts"("store_id", "token_hash");
CREATE INDEX "cart_items_store_id_idx" ON "cart_items"("store_id");
CREATE INDEX "cart_items_store_id_variant_id_idx" ON "cart_items"("store_id", "variant_id");
CREATE UNIQUE INDEX "cart_items_store_id_cart_id_variant_id_key" ON "cart_items"("store_id", "cart_id", "variant_id");
CREATE INDEX "orders_store_id_idx" ON "orders"("store_id");
CREATE INDEX "orders_store_id_created_at_id_idx" ON "orders"("store_id", "created_at" DESC, "id");
CREATE INDEX "orders_store_id_customer_id_created_at_idx" ON "orders"("store_id", "customer_id", "created_at" DESC);
CREATE INDEX "orders_store_id_fulfilment_status_created_at_idx" ON "orders"("store_id", "fulfilment_status", "created_at" DESC);
CREATE UNIQUE INDEX "orders_store_id_id_key" ON "orders"("store_id", "id");
CREATE UNIQUE INDEX "orders_store_id_order_number_key" ON "orders"("store_id", "order_number");
CREATE UNIQUE INDEX "orders_store_id_cart_id_key" ON "orders"("store_id", "cart_id");
CREATE INDEX "order_items_store_id_idx" ON "order_items"("store_id");
CREATE INDEX "order_items_store_id_order_id_idx" ON "order_items"("store_id", "order_id");
CREATE INDEX "order_items_store_id_variant_id_idx" ON "order_items"("store_id", "variant_id");
CREATE INDEX "order_events_store_id_idx" ON "order_events"("store_id");
CREATE INDEX "order_events_store_id_order_id_created_at_idx" ON "order_events"("store_id", "order_id", "created_at");
CREATE UNIQUE INDEX "order_counters_store_id_key" ON "order_counters"("store_id");
CREATE INDEX "checkout_idempotency_store_id_idx" ON "checkout_idempotency"("store_id");
CREATE INDEX "checkout_idempotency_store_id_cart_id_idx" ON "checkout_idempotency"("store_id", "cart_id");
CREATE INDEX "checkout_idempotency_store_id_customer_id_idx" ON "checkout_idempotency"("store_id", "customer_id");
CREATE INDEX "checkout_idempotency_store_id_order_id_idx" ON "checkout_idempotency"("store_id", "order_id");
CREATE UNIQUE INDEX "checkout_idempotency_store_id_key_hash_key" ON "checkout_idempotency"("store_id", "key_hash");
ALTER TABLE "carts" ADD CONSTRAINT "carts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "carts" ADD CONSTRAINT "carts_store_id_customer_id_fkey" FOREIGN KEY ("store_id", "customer_id") REFERENCES "customers"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_store_id_cart_id_fkey" FOREIGN KEY ("store_id", "cart_id") REFERENCES "carts"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_store_id_variant_id_fkey" FOREIGN KEY ("store_id", "variant_id") REFERENCES "variants"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_id_cart_id_fkey" FOREIGN KEY ("store_id", "cart_id") REFERENCES "carts"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_id_customer_id_fkey" FOREIGN KEY ("store_id", "customer_id") REFERENCES "customers"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_store_id_order_id_fkey" FOREIGN KEY ("store_id", "order_id") REFERENCES "orders"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_store_id_variant_id_fkey" FOREIGN KEY ("store_id", "variant_id") REFERENCES "variants"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_store_id_order_id_fkey" FOREIGN KEY ("store_id", "order_id") REFERENCES "orders"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_counters" ADD CONSTRAINT "order_counters_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checkout_idempotency" ADD CONSTRAINT "checkout_idempotency_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checkout_idempotency" ADD CONSTRAINT "checkout_idempotency_store_id_cart_id_fkey" FOREIGN KEY ("store_id", "cart_id") REFERENCES "carts"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checkout_idempotency" ADD CONSTRAINT "checkout_idempotency_store_id_customer_id_fkey" FOREIGN KEY ("store_id", "customer_id") REFERENCES "customers"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "checkout_idempotency" ADD CONSTRAINT "checkout_idempotency_store_id_order_id_fkey" FOREIGN KEY ("store_id", "order_id") REFERENCES "orders"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "store_settings"
  ADD CONSTRAINT "store_settings_shipping_check"
  CHECK (flat_shipping_amount >= 0 AND free_shipping_threshold >= 0);

ALTER TABLE "carts"
  ADD CONSTRAINT "carts_text_check"
  CHECK (btrim(token_hash) <> '' AND btrim(currency) <> '');

ALTER TABLE "cart_items"
  ADD CONSTRAINT "cart_items_quantity_check" CHECK (quantity > 0);

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_number_check" CHECK (order_number > 0),
  ADD CONSTRAINT "orders_amounts_check"
  CHECK (subtotal_amount >= 0 AND shipping_amount >= 0 AND tax_amount >= 0
    AND total_amount BETWEEN 0 AND 2000000000
    AND total_amount = subtotal_amount::bigint + shipping_amount + tax_amount),
  ADD CONSTRAINT "orders_cancellation_check"
  CHECK ((fulfilment_status = 'CANCELLED') = (cancelled_at IS NOT NULL)),
  ADD CONSTRAINT "orders_contact_check"
  CHECK (btrim(contact_name) <> '' AND btrim(contact_email) <> ''
    AND btrim(contact_phone) <> '' AND btrim(currency) <> ''),
  ADD CONSTRAINT "orders_address_check"
  CHECK (btrim(shipping_address_line1) <> '' AND btrim(shipping_city) <> ''
    AND length(shipping_country_code) = 2 AND length(btrim(shipping_country_code)) = 2);

-- Line totals are pre-tax. Checkout separately reconciles order tax with the sum of line taxes.
ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_amounts_check"
  CHECK (quantity > 0 AND unit_price_amount >= 0 AND tax_amount >= 0
    AND line_total_amount >= 0 AND line_total_amount = unit_price_amount::bigint * quantity),
  ADD CONSTRAINT "order_items_text_check"
  CHECK (btrim(product_title) <> '' AND btrim(variant_title) <> '' AND btrim(sku) <> '');

ALTER TABLE "checkout_idempotency"
  ADD CONSTRAINT "checkout_idempotency_hashes_check"
  CHECK (btrim(key_hash) <> '' AND btrim(request_hash) <> '');

ALTER TABLE "order_counters"
  ADD CONSTRAINT "order_counters_number_check" CHECK (last_number >= 0);

INSERT INTO "order_counters" ("id", "store_id")
SELECT uuidv7(), "id" FROM "stores";
