ALTER TABLE "products"
  ADD COLUMN "attributes" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "variants"
  ADD COLUMN "weight_grams" INTEGER;

ALTER TABLE "products"
  ADD CONSTRAINT "products_attributes_object"
  CHECK (jsonb_typeof("attributes") = 'object');

ALTER TABLE "variants"
  ADD CONSTRAINT "variants_weight_grams_nonnegative"
  CHECK ("weight_grams" IS NULL OR "weight_grams" >= 0);
