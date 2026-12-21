-- CreateEnum
CREATE TYPE "product_status" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "variant_status" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "category_id" UUID,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "product_status" NOT NULL DEFAULT 'DRAFT',
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_images" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "alt_text" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "variants" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "price_amount" INTEGER NOT NULL,
    "compare_at_amount" INTEGER,
    "track_stock" BOOLEAN NOT NULL DEFAULT true,
    "status" "variant_status" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_levels" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "quantity_on_hand" INTEGER NOT NULL DEFAULT 0,
    "allow_backorder" BOOLEAN NOT NULL DEFAULT false,
    "low_stock_threshold" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_levels_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "categories_store_id_idx" ON "categories"("store_id");

-- CreateIndex
CREATE INDEX "categories_store_parent_position_idx" ON "categories"("store_id", "parent_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "categories_store_id_id_key" ON "categories"("store_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "categories_store_slug_key" ON "categories"("store_id", "slug");

-- CreateIndex
CREATE INDEX "products_store_id_idx" ON "products"("store_id");

-- CreateIndex
CREATE INDEX "products_store_category_idx" ON "products"("store_id", "category_id");

-- CreateIndex
CREATE INDEX "products_store_status_created_id_idx" ON "products"("store_id", "status", "created_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "products_store_id_id_key" ON "products"("store_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "products_store_slug_key" ON "products"("store_id", "slug");

-- CreateIndex
CREATE INDEX "product_images_store_id_idx" ON "product_images"("store_id");

-- CreateIndex
CREATE INDEX "product_images_store_product_position_idx" ON "product_images"("store_id", "product_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "product_images_store_id_id_key" ON "product_images"("store_id", "id");

-- CreateIndex
CREATE INDEX "variants_store_id_idx" ON "variants"("store_id");

-- CreateIndex
CREATE INDEX "variants_store_product_idx" ON "variants"("store_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "variants_store_id_id_key" ON "variants"("store_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "variants_store_sku_key" ON "variants"("store_id", "sku");

-- CreateIndex
CREATE INDEX "inventory_levels_store_id_idx" ON "inventory_levels"("store_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_levels_store_id_id_key" ON "inventory_levels"("store_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_levels_store_variant_key" ON "inventory_levels"("store_id", "variant_id");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_store_id_parent_id_fkey" FOREIGN KEY ("store_id", "parent_id") REFERENCES "categories"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_store_id_category_id_fkey" FOREIGN KEY ("store_id", "category_id") REFERENCES "categories"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_store_id_product_id_fkey" FOREIGN KEY ("store_id", "product_id") REFERENCES "products"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "variants" ADD CONSTRAINT "variants_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "variants" ADD CONSTRAINT "variants_store_id_product_id_fkey" FOREIGN KEY ("store_id", "product_id") REFERENCES "products"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_store_id_variant_id_fkey" FOREIGN KEY ("store_id", "variant_id") REFERENCES "variants"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Prisma schema cannot represent these domain checks; keep them in the migration SQL.
ALTER TABLE "variants" ADD CONSTRAINT "variants_price_amount_nonnegative"
  CHECK ("price_amount" >= 0);
ALTER TABLE "variants" ADD CONSTRAINT "variants_compare_at_not_below_price"
  CHECK ("compare_at_amount" IS NULL OR "compare_at_amount" >= "price_amount");
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_quantity_nonnegative"
  CHECK ("quantity_on_hand" >= 0);
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_not_self"
  CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
ALTER TABLE "categories" ADD CONSTRAINT "categories_position_nonnegative"
  CHECK ("position" >= 0);
ALTER TABLE "products" ADD CONSTRAINT "products_archive_status_consistent"
  CHECK (("status" = 'ARCHIVED') = ("archived_at" IS NOT NULL));
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_low_stock_threshold_nonnegative"
  CHECK ("low_stock_threshold" >= 0);
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_position_nonnegative"
  CHECK ("position" >= 0);
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_url_http"
  CHECK ("url" ~ '^https?://');
ALTER TABLE "categories" ADD CONSTRAINT "categories_slug_format"
  CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE "products" ADD CONSTRAINT "products_slug_format"
  CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE "categories" ADD CONSTRAINT "categories_name_not_blank"
  CHECK (length(btrim("name")) > 0);
ALTER TABLE "products" ADD CONSTRAINT "products_title_not_blank"
  CHECK (length(btrim("title")) > 0);
ALTER TABLE "variants" ADD CONSTRAINT "variants_title_not_blank"
  CHECK (length(btrim("title")) > 0);
ALTER TABLE "variants" ADD CONSTRAINT "variants_sku_not_blank"
  CHECK (length(btrim("sku")) > 0);
