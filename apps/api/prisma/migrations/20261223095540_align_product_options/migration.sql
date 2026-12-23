/*
  Warnings:

  - A unique constraint covering the columns `[store_id,id]` on the table `product_option_values` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[store_id,id]` on the table `product_options` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateIndex
CREATE UNIQUE INDEX "product_option_values_store_id_id_key" ON "product_option_values"("store_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "product_options_store_id_id_key" ON "product_options"("store_id", "id");

-- RenameForeignKey
ALTER TABLE "product_option_values" RENAME CONSTRAINT "product_option_values_store_id_option_id_fkey" TO "product_option_values_store_id_option_id_product_id_fkey";

-- RenameForeignKey
ALTER TABLE "variant_option_values" RENAME CONSTRAINT "variant_option_values_store_id_product_id_option_id_fkey" TO "variant_option_values_store_id_option_id_product_id_fkey";

-- RenameForeignKey
ALTER TABLE "variant_option_values" RENAME CONSTRAINT "variant_option_values_store_id_product_id_variant_id_fkey" TO "variant_option_values_store_id_variant_id_product_id_fkey";

-- AddForeignKey
ALTER TABLE "variant_option_values" ADD CONSTRAINT "variant_option_values_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
