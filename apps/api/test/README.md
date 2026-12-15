# API tests

Unit tests live beside source files or under `test/support`; end-to-end tests use Supertest and each test file creates and closes its own Nest app. The e2e Vitest setup loads the repository root `.env`, supplies harmless missing values, and sets `DATABASE_URL` from `TEST_DATABASE_URL` before importing application modules. It refuses to boot unless that URL names a database ending in `_test`.

The support controller and module exist only under `test/support` for request-level checks. Never import `TestSupportModule` into `AppModule` or production source.
