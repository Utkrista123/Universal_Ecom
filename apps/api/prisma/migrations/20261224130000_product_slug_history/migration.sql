CREATE TABLE "product_slugs" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "store_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    CONSTRAINT "product_slugs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_slugs_slug_check" CHECK ("slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

CREATE UNIQUE INDEX "product_slugs_store_id_id_key" ON "product_slugs"("store_id", "id");
CREATE UNIQUE INDEX "product_slugs_store_slug_key" ON "product_slugs"("store_id", "slug");
CREATE INDEX "product_slugs_store_product_idx" ON "product_slugs"("store_id", "product_id");

ALTER TABLE "product_slugs" ADD CONSTRAINT "product_slugs_store_fkey"
  FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_slugs" ADD CONSTRAINT "product_slugs_store_product_fkey"
  FOREIGN KEY ("store_id", "product_id") REFERENCES "products"("store_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "product_slugs" ("id", "store_id", "product_id", "slug")
SELECT uuidv7(), "store_id", "id", "slug" FROM "products";
