ALTER TABLE "products" ADD COLUMN "seo_title" TEXT;
ALTER TABLE "products" ADD COLUMN "seo_description" TEXT;
ALTER TABLE "products" ADD CONSTRAINT "products_seo_title_length_check"
  CHECK ("seo_title" IS NULL OR (char_length("seo_title") BETWEEN 1 AND 70));
ALTER TABLE "products" ADD CONSTRAINT "products_seo_description_length_check"
  CHECK ("seo_description" IS NULL OR (char_length("seo_description") BETWEEN 1 AND 160));
