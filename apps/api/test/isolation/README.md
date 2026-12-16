# Tenant isolation tests

This folder contains the API tenant isolation e2e gate: model-level database checks, route and request-confusion checks, deliberate client mutants, resolver-cache checks, and tenant log checks. Run it with `pnpm test:isolation`; the tests require the isolated `_test` database configured by the e2e safety guard.
