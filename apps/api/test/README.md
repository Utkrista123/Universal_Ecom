# API tests

Unit tests live beside source files or under `test/support`; end-to-end tests use Supertest and each test file creates and closes its own Nest app. The e2e Vitest setup loads the repository root `.env`, supplies harmless missing values, and sets `DATABASE_URL` from `TEST_DATABASE_URL` before importing application modules. It refuses to boot unless that URL names a database ending in `_test`.

The support controller and module exist only under `test/support` for request-level checks. Never import `TestSupportModule` into `AppModule` or production source.

Tenant isolation end-to-end suites live in `test/isolation/` and have a separate CI gate. The route registry, request attack matrix, per-model scoped-client harness, deliberately broken client mutants, cache checks, and request-log checks are maintained there. Run `pnpm test:isolation` for that gate or `pnpm --filter @repo/api test:e2e:other` for all remaining e2e files.
