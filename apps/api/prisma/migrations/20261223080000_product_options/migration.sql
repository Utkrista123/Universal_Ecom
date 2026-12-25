ALTER TABLE "variants" ADD COLUMN "option_key" TEXT;

CREATE TABLE "product_options" ("id" UUID NOT NULL, "store_id" UUID NOT NULL, "product_id" UUID NOT NULL, "name" TEXT NOT NULL, "position" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMPTZ(6) NOT NULL, CONSTRAINT "product_options_pkey" PRIMARY KEY ("id"));
CREATE TABLE "product_option_values" ("id" UUID NOT NULL, "store_id" UUID NOT NULL, "product_id" UUID NOT NULL, "option_id" UUID NOT NULL, "value" TEXT NOT NULL, "position" INTEGER NOT NULL DEFAULT 0, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMPTZ(6) NOT NULL, CONSTRAINT "product_option_values_pkey" PRIMARY KEY ("id"));
CREATE TABLE "variant_option_values" ("store_id" UUID NOT NULL, "product_id" UUID NOT NULL, "variant_id" UUID NOT NULL, "option_id" UUID NOT NULL, "option_value_id" UUID NOT NULL, CONSTRAINT "variant_option_values_pkey" PRIMARY KEY ("store_id", "variant_id", "option_id"));

CREATE UNIQUE INDEX "variants_store_id_id_product_id_key" ON "variants"("store_id", "id", "product_id");
CREATE UNIQUE INDEX "variants_store_product_option_key_key" ON "variants"("store_id", "product_id", "option_key");
CREATE UNIQUE INDEX "product_options_store_id_id_product_id_key" ON "product_options"("store_id", "id", "product_id");
CREATE UNIQUE INDEX "product_options_store_product_name_key" ON "product_options"("store_id", "product_id", "name");
CREATE UNIQUE INDEX "product_option_values_store_id_id_option_id_key" ON "product_option_values"("store_id", "id", "option_id");
CREATE UNIQUE INDEX "product_option_values_store_option_value_key" ON "product_option_values"("store_id", "option_id", "value");
CREATE INDEX "product_options_store_product_position_idx" ON "product_options"("store_id", "product_id", "position", "id");
CREATE INDEX "product_option_values_store_option_position_idx" ON "product_option_values"("store_id", "option_id", "position", "id");
CREATE INDEX "variant_option_values_store_product_variant_idx" ON "variant_option_values"("store_id", "product_id", "variant_id");

ALTER TABLE "product_options" ADD CONSTRAINT "product_options_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_store_id_product_id_fkey" FOREIGN KEY ("store_id", "product_id") REFERENCES "products"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_store_id_product_id_fkey" FOREIGN KEY ("store_id", "product_id") REFERENCES "products"("store_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_store_id_option_id_fkey" FOREIGN KEY ("store_id", "option_id", "product_id") REFERENCES "product_options"("store_id", "id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "variant_option_values" ADD CONSTRAINT "variant_option_values_store_id_product_id_variant_id_fkey" FOREIGN KEY ("store_id", "variant_id", "product_id") REFERENCES "variants"("store_id", "id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "variant_option_values" ADD CONSTRAINT "variant_option_values_store_id_product_id_option_id_fkey" FOREIGN KEY ("store_id", "option_id", "product_id") REFERENCES "product_options"("store_id", "id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "variant_option_values" ADD CONSTRAINT "variant_option_values_store_id_option_value_id_option_id_fkey" FOREIGN KEY ("store_id", "option_value_id", "option_id") REFERENCES "product_option_values"("store_id", "id", "option_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "product_options" ADD CONSTRAINT "product_options_name_not_blank" CHECK (length(btrim("name")) > 0);
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_name_length" CHECK (char_length("name") <= 50);
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_value_not_blank" CHECK (length(btrim("value")) > 0);
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_value_length" CHECK (char_length("value") <= 100);
ALTER TABLE "product_options" ADD CONSTRAINT "product_options_position_nonnegative" CHECK ("position" >= 0);
ALTER TABLE "product_option_values" ADD CONSTRAINT "product_option_values_position_nonnegative" CHECK ("position" >= 0);
