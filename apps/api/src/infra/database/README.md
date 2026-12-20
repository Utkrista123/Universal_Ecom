# Tenant database access

Feature code uses `TenantDbService.db` inside a request and `TenantDbService.forStore(storeId)` for jobs, scripts, and tests. Both return a facade with only store-owned model delegates and an interactive `$transaction`; the query extension adds the active `storeId` to every supported operation. Global models and Prisma lifecycle or raw-query methods are not exposed.

`PrismaService` remains available to the store resolver, seed, health probe, and database infrastructure. The resolver is the only feature-adjacent code allowed to read store-owned rows without a tenant context. Nested writes and store relation writes are rejected because their related rows cannot be independently scoped by this client. Relation includes also are not filtered; use same-tenant composite foreign keys when related store-owned tables are added. PostgreSQL row-level security remains the second lock planned for Phase 15.

Staff feature code accesses global `User`, `Membership`, `StaffSession`, and the required `Store` status projection only through `StaffIdentityRepository`. Its methods select only operation-specific fields; only the login lookup may return `passwordHash`. Platform routes use the narrow `StoreAdminGlobalService`, which exposes named store, domain, API-key and audit operations, plus an atomic store-switch-and-audit operation. Every mutation and audit row share a transaction. Feature modules must not inject `PrismaService` or use the generated Prisma client directly.

`AuditLog` is global, append-only data with a nullable `storeId` exception. The model registry lists it in `GLOBAL_MODELS` and `GLOBAL_MODELS_WITH_STORE_ID`. Audit writes are action-typed and metadata fields are allowlisted. The database trigger rejects `UPDATE` and `DELETE`; code must never add audit update/delete methods.

## Adding a store-owned table

1. Add a required `storeId` field, its foreign key and index, and per-store unique constraints.
2. Use composite foreign keys `(store_id, id)` for relations between store-owned rows.
3. Confirm Prisma generation exposes the model and its `storeId` scalar field; the model registry classifies it automatically.
4. Add a valid fixture factory and cleanup function to the tenant isolation e2e harness before shipping.
5. Use one model write at a time; nested writes and relation-form `store` inputs are not supported.

Feature code may import Prisma model and enum types from `db-types.ts`. It must not import a runtime Prisma client or reach the generated client directly.
