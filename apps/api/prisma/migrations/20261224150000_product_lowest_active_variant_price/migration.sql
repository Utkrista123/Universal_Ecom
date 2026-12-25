ALTER TABLE "products"
  ADD COLUMN "lowest_active_variant_price" INTEGER;

UPDATE "products" AS p
SET "lowest_active_variant_price" = prices."lowest_price"
FROM (
  SELECT
    "store_id",
    "product_id",
    MIN("price_amount") AS "lowest_price"
  FROM "variants"
  WHERE "status" = 'ACTIVE'
  GROUP BY "store_id", "product_id"
) AS prices
WHERE p."store_id" = prices."store_id"
  AND p."id" = prices."product_id";

CREATE INDEX "products_store_price_id_idx"
  ON "products"("store_id", "lowest_active_variant_price", "id");
