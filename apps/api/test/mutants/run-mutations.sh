#!/usr/bin/env bash
set -Eeuo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root/apps/api"
patch_dir="test/mutants"
active_patch=''
active_file=''
active_pattern=''
active_id=''
active_expected=''
started_at=0

if [[ -n "$(git status --porcelain --untracked-files=all)" ]]; then
  echo 'Refusing to run mutations: the working tree is not clean.' >&2
  exit 2
fi

for patch_file in "$patch_dir"/*.patch; do
  patch_name="${patch_file##*/}"
  if ! git -C "$repo_root" apply --check "$repo_root/apps/api/$patch_file"; then
    echo "Refusing to run mutations: patch preflight failed for $patch_name." >&2
    exit 2
  fi
  echo "patch preflight OK: $patch_name"
done

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ -n "$active_patch" ]]; then
    echo "Restoring $active_id from patch reversal."
    git -C "$repo_root" apply --reverse "$repo_root/apps/api/$active_patch"
    if ! pnpm exec vitest run --config ./vitest.config.e2e.ts \
      --reporter=dot "$active_file" -t "$active_pattern"; then
      echo "Restored tests failed after interruption: $active_id" >&2
      status=1
    fi
  fi
  exit "$status"
}
trap cleanup EXIT INT TERM

assert_green() {
  local label="$1"
  shift
  local output
  output="$(mktemp)"
  local started=$SECONDS
  if ! "$@" >"$output" 2>&1; then
    cat "$output" >&2
    rm -f "$output"
    echo "$label failed (runtime $((SECONDS - started))s)." >&2
    return 1
  fi
  cat "$output"
  rm -f "$output"
  echo "$label passed (runtime $((SECONDS - started))s)."
}

typecheck_mutation() {
  assert_green "${active_id} mutated typecheck" pnpm typecheck
}

run_mutant() {
  local id="$1" patch="$2" file="$3" pattern="$4" expected_list="$5"
  local patch_path="$patch_dir/$patch"
  local result_file output_file mutation_status runtime observed expected
  active_id="$id"
  active_patch=''
  active_file="$file"
  active_pattern="$pattern"
  active_expected="$expected_list"
  result_file="$(mktemp)"
  output_file="$(mktemp)"
  started_at=$SECONDS

  git -C "$repo_root" apply --check "$repo_root/apps/api/$patch_path"
  git -C "$repo_root" apply "$repo_root/apps/api/$patch_path"
  active_patch="$patch_path"
  typecheck_mutation

  set +e
  pnpm exec vitest run --config ./vitest.config.e2e.ts --reporter=json \
    --outputFile "$result_file" "$file" -t "$pattern" >"$output_file" 2>&1
  mutation_status=$?
  set -e
  cat "$output_file"

  if [[ ! -s "$result_file" ]]; then
    echo "$id produced no Vitest JSON report; treating it as a crash or timeout." >&2
    return 1
  fi
  observed="$(node --input-type=module - "$result_file" <<'NODE'
import fs from 'node:fs';
const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const failures = (report.testResults ?? []).flatMap((suite) =>
  (suite.assertionResults ?? [])
    .filter((assertion) => assertion.status === 'failed')
    .map((assertion) => assertion.fullName),
);
const failedSuitesWithoutAssertion = (report.testResults ?? []).some((suite) =>
  suite.status === 'failed' &&
  !(suite.assertionResults ?? []).some((assertion) => assertion.status === 'failed'),
);
if (report.numRuntimeErrorTestSuites > 0 || failedSuitesWithoutAssertion) {
  console.error('Vitest reported a failed suite or runtime error.');
  process.exit(3);
}
process.stdout.write(failures.sort().join('\n'));
NODE
  )" || return 1
  expected="$(printf '%s' "$expected_list" | tr ',' '\n' | sort)"
  if [[ "$mutation_status" -eq 0 || "$observed" != "$expected" ]]; then
    echo "Mutation failure set mismatch for $id." >&2
    printf 'Expected assertion failures:\n%s\nObserved assertion failures:\n%s\n' \
      "$expected" "${observed:-<none>}" >&2
    return 1
  fi
  runtime=$((SECONDS - started_at))
  printf 'Mutation %s red (runtime %ss). Exact failures:\n%s\n' "$id" "$runtime" "$observed"

  git apply --reverse "$active_patch"
  active_patch=''
  active_id=''
  assert_green "$id restored tests" \
    pnpm exec vitest run --config ./vitest.config.e2e.ts \
      --reporter=dot "$file" -t "$pattern"
  rm -f "$result_file" "$output_file"
}

assert_green 'Green full e2e baseline' pnpm test:e2e

run_mutant store-key-revocation 01-store-key-revocation.patch \
  test/auth/live-state-stage3.e2e-spec.ts 'store resolver rejects a revoked API key' \
  'Stage 3 live authentication state over HTTP store resolver rejects a revoked API key after it first resolves the store'
run_mutant customer-store-id-equality 02-customer-store-id-equality.patch \
  test/auth/customer-token-confusion.e2e-spec.ts 'rejects a store A token with store B key' \
  'customer token confusion e2e rejects a store A token with store B key'
run_mutant customer-session-revocation 03-customer-session-revocation.patch \
  test/auth/live-state-stage3.e2e-spec.ts 'customer guard rejects a revoked session' \
  'Stage 3 live authentication state over HTTP customer guard rejects a revoked session after the token first works'
run_mutant staff-live-role 04-staff-live-role.patch \
  test/auth/live-state-stage3.e2e-spec.ts 'permission guard applies OWNER to STAFF downgrade' \
  'Stage 3 live authentication state over HTTP permission guard applies OWNER to STAFF downgrade on the next request'
run_mutant platform-live-flag 05-platform-live-flag.patch \
  test/auth/live-state-stage3.e2e-spec.ts 'platform guard returns forbidden after platform demotion' \
  'Stage 3 live authentication state over HTTP platform guard returns forbidden after platform demotion without membership'
run_mutant wrong-audience 06-wrong-audience.patch \
  test/isolation/forged-token-matrix.e2e-spec.ts 'wrong audience' \
  'forged and malformed access tokens customer | wrong audience | customer route,forged and malformed access tokens staff | wrong audience | staff route,forged and malformed access tokens staff | wrong audience | platform route'
run_mutant reuse-family-revocation 07-reuse-family-revocation.patch \
  test/auth/refresh-stage3.e2e-spec.ts 'reuse after grace revokes refresh and access in the family' \
  'Stage 3 refresh behavior over HTTP customer reuse after grace revokes refresh and access in the family,Stage 3 refresh behavior over HTTP staff reuse after grace revokes refresh and access in the family'
run_mutant family-lock-skipped 08-family-lock-skipped.patch \
  test/auth/refresh-family-race.e2e-spec.ts 'cannot insert a live session after family logout|logout-all revokes a family|reuse detection revokes the family|password change revokes another family' \
  'refresh family revocation race customer refresh cannot insert a live session after family logout,refresh family revocation race staff refresh cannot insert a live session after family logout,refresh family revocation race logout-all revokes a family whose replacement refresh is in flight,refresh family revocation race reuse detection revokes the family while the newest token is rotating,refresh family revocation race password change revokes another family whose replacement refresh is in flight'
run_mutant request-body-logged 09-request-body-logged.patch \
  test/auth/auth-log-secrets-stage4.e2e-spec.ts 'captures logs, redacts request and response secrets' \
  'Stage 4 auth log secret redaction over HTTP captures logs, redacts request and response secrets, and records the actual path'
run_mutant authorization-redaction-disabled 10-authorization-redaction-disabled.patch \
  test/auth/auth-log-secrets-stage4.e2e-spec.ts 'captures logs, redacts request and response secrets' \
  'Stage 4 auth log secret redaction over HTTP captures logs, redacts request and response secrets, and records the actual path'

echo 'All eight primary and two additional log mutations were detected; targeted tests passed again after restoration.'
