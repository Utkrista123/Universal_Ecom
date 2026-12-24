ALTER TABLE "product_slugs" ALTER COLUMN "id" DROP DEFAULT;
ALTER TABLE "product_slugs" RENAME CONSTRAINT "product_slugs_store_fkey"
  TO "product_slugs_store_id_fkey";
ALTER TABLE "product_slugs" RENAME CONSTRAINT "product_slugs_store_product_fkey"
  TO "product_slugs_store_id_product_id_fkey";
