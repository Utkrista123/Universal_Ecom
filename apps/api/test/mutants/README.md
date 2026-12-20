# Stage 4 mutation patches

Each patch starts with a one-line `Description:`. `run-mutations.sh` applies one patch at a time, verifies the expected assertion failures, reverses it, and reruns that mutant's target tests. Run only from a clean tree with the approved Stage 4 commits present.

- `01-store-key-revocation.patch` — Store resolver accepts a revoked API key.
- `02-customer-session-read-filter.patch` — CustomerSession unique reads omit the active store filter.
- `03-customer-session-revocation.patch` — Customer guard accepts a revoked session.
- `04-staff-live-role.patch` — Staff guard trusts the token role instead of the live membership role.
- `05-platform-live-flag.patch` — Platform guard trusts the token flag instead of the live platform flag.
- `06-wrong-audience.patch` — Access-token verification accepts tokens with the wrong audience.
- `07-reuse-family-revocation.patch` — Reuse after grace no longer revokes either audience's family.
- `08-family-lock-skipped.patch` — Customer and staff family locks are skipped in refresh and revoke transactions.
- `09-request-body-logged.patch` — Request serializer logs the unredacted JSON body.
- `10-authorization-redaction-disabled.patch` — Request logger stops redacting the Authorization header.
- `11-combined-customer-store-isolation.patch` — Customer guard equality and CustomerSession read scoping are both removed.
- `12-cross-store-three-layer-bypass.patch` — Customer guard equality and both scoped customer reads are removed.

Mutation expectations:

- Patch 02: `customer session tenant scope adds store ID to CustomerSession unique reads`.
- Patch 11: expected to survive because the later `Customer.findUnique` remains store-scoped; test `customer token confusion e2e rejects a store A token with store B key` must pass. Any unexpected red result is a mismatch.
- Patch 12: `customer token confusion e2e rejects a store A token with store B key`.
- Patch 02’s store-ID injection is also covered across tenant-owned models, including unique reads, by `apps/api/test/isolation/isolation-harness-mutants.e2e-spec.ts` (`noReadFilter` fault).

Additional candidates, outside the eight above:

- Skip `usedAt` marking — `customer rotation makes the old refresh token unusable`; `staff rotation makes the old refresh token unusable`.
- Ignore the grace window — `customer reuse within grace rejects the old token without revoking the family`; `staff reuse within grace rejects the old token without revoking the family`.
- Remove the staff scope recheck — `staff refresh rechecks membership after the session read`.
- Remove the post-lock revoked-session recheck — `customer refresh rejects a session revoked after its initial read`.
- Log the raw request body — `Stage 4 auth log secret redaction over HTTP captures logs, redacts request and response secrets, and records the actual path`.
- Disable Authorization redaction — `Stage 4 auth log secret redaction over HTTP captures logs, redacts request and response secrets, and records the actual path`.
