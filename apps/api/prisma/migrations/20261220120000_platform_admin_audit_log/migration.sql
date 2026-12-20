CREATE TYPE "audit_action" AS ENUM (
  'PLATFORM_STORE_CREATED',
  'PLATFORM_STORE_STATUS_CHANGED',
  'PLATFORM_DOMAIN_ADDED',
  'PLATFORM_DOMAIN_REMOVED',
  'PLATFORM_DOMAIN_PRIMARY_CHANGED',
  'PLATFORM_API_KEY_CREATED',
  'PLATFORM_API_KEY_REVOKED',
  'PLATFORM_ADMIN_STORE_ACCESS'
);

CREATE TABLE "audit_logs" (
  "id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actor_user_id" UUID,
  "store_id" UUID,
  "action" "audit_action" NOT NULL,
  "target_type" TEXT NOT NULL,
  "target_id" TEXT,
  "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "request_id" TEXT,

  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "audit_logs_created_at_id_idx"
  ON "audit_logs" ("created_at" DESC, "id" DESC);
CREATE INDEX "audit_logs_store_id_created_at_id_idx"
  ON "audit_logs" ("store_id", "created_at" DESC, "id" DESC);
CREATE INDEX "audit_logs_action_created_at_id_idx"
  ON "audit_logs" ("action", "created_at" DESC, "id" DESC);
CREATE INDEX "audit_logs_actor_user_id_created_at_id_idx"
  ON "audit_logs" ("actor_user_id", "created_at" DESC, "id" DESC);

ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_store_id_fkey"
  FOREIGN KEY ("store_id") REFERENCES "stores" ("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "reject_audit_log_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$;

CREATE TRIGGER "audit_logs_append_only"
BEFORE UPDATE OR DELETE ON "audit_logs"
FOR EACH ROW EXECUTE FUNCTION "reject_audit_log_mutation"();
