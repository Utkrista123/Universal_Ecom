-- CreateEnum
CREATE TYPE "store_status" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateTable
CREATE TABLE "stores" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "store_status" NOT NULL DEFAULT 'ACTIVE',
    "currency" TEXT NOT NULL DEFAULT 'NPR',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kathmandu',
    "default_locale" TEXT NOT NULL DEFAULT 'en',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_domains" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "host" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_settings" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "contact_email" TEXT,
    "contact_phone" TEXT,
    "primary_color" TEXT,
    "logo_url" TEXT,
    "supported_locales" TEXT[] DEFAULT ARRAY['en']::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_api_keys" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key_prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stores_slug_key" ON "stores"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "store_domains_host_key" ON "store_domains"("host");

-- CreateIndex
CREATE INDEX "store_domains_store_id_idx" ON "store_domains"("store_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_settings_store_id_key" ON "store_settings"("store_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_api_keys_key_hash_key" ON "store_api_keys"("key_hash");

-- CreateIndex
CREATE INDEX "store_api_keys_store_id_idx" ON "store_api_keys"("store_id");

-- AddForeignKey
ALTER TABLE "store_domains" ADD CONSTRAINT "store_domains_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_api_keys" ADD CONSTRAINT "store_api_keys_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each store has at most one primary domain
CREATE UNIQUE INDEX "store_domains_one_primary_per_store"
  ON "store_domains" ("store_id")
  WHERE "is_primary" = true;

-- Slug: 3-40 characters, lowercase letters, digits and hyphens, no leading or trailing hyphen
ALTER TABLE "stores" ADD CONSTRAINT "stores_slug_format"
  CHECK ("slug" ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$');

-- Currency: three capital letters (ISO 4217 style)
ALTER TABLE "stores" ADD CONSTRAINT "stores_currency_format"
  CHECK ("currency" ~ '^[A-Z]{3}$');

-- Domain host: lowercase only, no port, no path, no spaces
ALTER TABLE "store_domains" ADD CONSTRAINT "store_domains_host_format"
  CHECK ("host" = lower("host") AND "host" ~ '^[a-z0-9.-]+$');

-- API key hash: SHA-256 as 64 lowercase hex characters
ALTER TABLE "store_api_keys" ADD CONSTRAINT "store_api_keys_hash_format"
  CHECK ("key_hash" ~ '^[a-f0-9]{64}$');