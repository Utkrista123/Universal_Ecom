#!/usr/bin/env bash
set -Eeuo pipefail

skip_baseline=false
only_mutant=''
while (($# > 0)); do
  argument="$1"
  shift
  case "$argument" in
    --skip-baseline) skip_baseline=true ;;
    --only)
      if (($# == 0)); then echo 'Missing mutant number after --only.' >&2; exit 2; fi
      only_mutant="$1"
      shift
      ;;
    --only=*) only_mutant="${argument#--only=}" ;;
    -h|--help) echo 'Usage: test/mutants/run-mutations.sh [--skip-baseline] [--only NUMBER]'; exit 0 ;;
    *) echo "Unknown argument: $argument" >&2; exit 2 ;;
  esac
done
if [[ -n "$only_mutant" ]]; then
  if [[ ! "$only_mutant" =~ ^[0-9]{1,2}$ ]] || ((10#$only_mutant < 1 || 10#$only_mutant > 12)); then
    echo 'Mutant number must be between 1 and 12.' >&2
    exit 2
  fi
  printf -v only_mutant '%02d' "$((10#$only_mutant))"
fi

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root/apps/api"
patch_dir='test/mutants'
active_patch=''
active_file=''
active_pattern=''
active_id=''
declare -a summary_patch=() summary_expected=() summary_observed=() summary_result=()
mismatch_count=0

if [[ -n "$(git status --porcelain --untracked-files=all)" ]]; then
  echo 'Refusing to run mutations: the working tree is not clean.' >&2
  exit 2
fi

if ! pnpm typecheck; then
  echo 'baseline typecheck failed' >&2
  exit 1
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
    if ! pnpm exec vitest run --config ./vitest.config.e2e.ts --reporter=dot "$active_file" -t "$active_pattern"; then
      echo "Restored tests failed after interruption: $active_id" >&2
      status=1
    fi
  fi
  exit "$status"
}
trap cleanup EXIT INT TERM

assert_green() {
  local label="$1" output started
  shift
  output="$(mktemp)"
  started=$SECONDS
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

record_result() {
  local patch="$1" expected="$2" observed="$3" result="$4"
  summary_patch+=("$patch")
  summary_expected+=("${expected//$'\n'/; }")
  summary_observed+=("${observed//$'\n'/; }")
  summary_result+=("$result")
  if [[ "$result" != 'DETECTED' && "$result" != 'EXPECTED_SURVIVE' ]]; then
    mismatch_count=$((mismatch_count + 1))
  fi
}

normalize_test_names() {
  printf '%s\n' "$1" | sed -E "s/'//g; s/[[:space:]]+/ /g; s/^ //; s/ $//" | sed '/^$/d' | sort
}

restore_and_test() {
  local patch_path="$1" file="$2" pattern="$3"
  git -C "$repo_root" apply --reverse "$repo_root/apps/api/$patch_path"
  active_patch=''
  pnpm exec vitest run --config ./vitest.config.e2e.ts --reporter=dot "$file" -t "$pattern"
}

run_mutant() {
  local id="$1" patch="$2" file="$3" pattern="$4" expected_list="$5"
  local expectation="${6:-DETECTED}" reason="${7:-}"
  local patch_path="$patch_dir/$patch" result_file output_file report_file
  local mutation_status expected observed passed report_kind runtime result started expected_label
  if [[ -n "$only_mutant" && "${patch:0:2}" != "$only_mutant" ]]; then return 0; fi
  started=$SECONDS
  active_id="$id"
  active_file="$file"
  active_pattern="$pattern"

  if ! git -C "$repo_root" apply --check "$repo_root/apps/api/$patch_path"; then
    record_result "$patch" "$expected_list" '<patch did not apply>' 'PATCH_FAIL'
    return 0
  fi
  if ! git -C "$repo_root" apply "$repo_root/apps/api/$patch_path"; then
    record_result "$patch" "$expected_list" '<patch application failed>' 'PATCH_FAIL'
    return 0
  fi
  active_patch="$patch_path"

  output_file="$(mktemp)"
  if ! pnpm typecheck >"$output_file" 2>&1; then
    cat "$output_file"
    rm -f "$output_file"
    result='TYPECHECK_FAIL'
    observed='<mutated typecheck failed>'
    if ! restore_and_test "$patch_path" "$file" "$pattern"; then result='RESTORE_FAIL'; fi
    record_result "$patch" "$expected_list" "$observed" "$result"
    active_id=''
    return 0
  fi
  rm -f "$output_file"

  result_file="$(mktemp)"
  output_file="$(mktemp)"
  report_file="$(mktemp)"
  set +e
  pnpm exec vitest run --config ./vitest.config.e2e.ts --reporter=json --outputFile "$result_file" "$file" -t "$pattern" >"$output_file" 2>&1
  mutation_status=$?
  set -e
  cat "$output_file"

  if [[ ! -s "$result_file" ]]; then
    report_kind='CRASH'
    observed='<no Vitest JSON report>'
    passed=''
  elif ! node --input-type=module - "$result_file" >"$report_file" <<'NODE'
import fs from 'node:fs';
const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const failures = (report.testResults ?? []).flatMap((suite) =>
  (suite.assertionResults ?? []).filter((test) => test.status === 'failed').map((test) => test.fullName),
);
const passed = (report.testResults ?? []).flatMap((suite) =>
  (suite.assertionResults ?? []).filter((test) => test.status === 'passed').map((test) => test.fullName),
);
const crash = report.numRuntimeErrorTestSuites > 0 || (report.testResults ?? []).some((suite) =>
  suite.status === 'failed' && !(suite.assertionResults ?? []).some((test) => test.status === 'failed'),
);
process.stdout.write(JSON.stringify({ kind: crash ? 'CRASH' : 'ASSERTIONS', failures: failures.sort(), passed: passed.sort() }));
NODE
  then
    report_kind='CRASH'
    observed='<invalid Vitest JSON report>'
    passed=''
  else
    report_kind="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).kind)' "$report_file")"
    observed="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).failures.join("\n"))' "$report_file")"
    passed="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).passed.join("\n"))' "$report_file")"
  fi

  expected="$(normalize_test_names "$expected_list")"
  observed="$(normalize_test_names "$observed")"
  passed="$(normalize_test_names "$passed")"
  expected_label="${expected_list//$'\n'/; }"
  if [[ "$expectation" == 'EXPECTED_SURVIVE' ]]; then
    expected_label="expected to survive: $reason; target: $expected_label"
    if [[ "$report_kind" == 'CRASH' ]]; then
      result='CRASH'
    elif [[ "$mutation_status" -eq 0 && -z "$observed" && "$passed" == "$expected" ]]; then
      result='EXPECTED_SURVIVE'
      observed='<no assertion failures; target passed>'
    else
      result='UNEXPECTED_CHANGE'
    fi
  elif [[ "$report_kind" == 'CRASH' ]]; then
    result='CRASH'
  elif [[ "$mutation_status" -ne 0 && "$observed" == "$expected" ]]; then
    result='DETECTED'
  elif [[ "$mutation_status" -eq 0 && -z "$observed" ]]; then
    result='SURVIVED'
  else
    result='MISMATCH'
  fi

  if ! restore_and_test "$patch_path" "$file" "$pattern"; then result='RESTORE_FAIL'; fi
  runtime=$((SECONDS - started))
  printf '%s: %s (runtime %ss)\n' "$id" "$result" "$runtime"
  record_result "$patch" "$expected_label" "${observed:-<none>}" "$result"
  rm -f "$result_file" "$output_file" "$report_file"
  active_id=''
}

if [[ "$skip_baseline" == true ]]; then
  echo 'Skipping full e2e baseline by request; use only after verifying this clean tree.'
else
  assert_green 'Green full e2e baseline' pnpm test:e2e || exit 1
fi

run_mutant store-key-revocation 01-store-key-revocation.patch test/auth/live-state-stage3.e2e-spec.ts 'store resolver rejects a revoked API key' 'Stage 3 live authentication state over HTTP store resolver rejects a revoked API key after it first resolves the store'
run_mutant customer-session-read-filter 02-customer-session-read-filter.patch test/auth/customer-session-tenant-scope.e2e-spec.ts 'adds store ID to CustomerSession unique reads' 'customer session tenant scope adds store ID to CustomerSession unique reads'
run_mutant customer-session-revocation 03-customer-session-revocation.patch test/auth/live-state-stage3.e2e-spec.ts 'customer guard rejects a revoked session' 'Stage 3 live authentication state over HTTP customer guard rejects a revoked session after the token first works'
run_mutant staff-live-role 04-staff-live-role.patch test/auth/live-state-stage3.e2e-spec.ts 'permission guard applies OWNER to STAFF downgrade' 'Stage 3 live authentication state over HTTP permission guard applies OWNER to STAFF downgrade on the next request'
run_mutant platform-live-flag 05-platform-live-flag.patch test/auth/live-state-stage3.e2e-spec.ts 'platform guard returns forbidden after platform demotion' 'Stage 3 live authentication state over HTTP platform guard returns forbidden after platform demotion without membership'
run_mutant wrong-audience 06-wrong-audience.patch test/isolation/forged-token-matrix.e2e-spec.ts 'wrong audience' $'forged and malformed access tokens customer | wrong audience | customer route\nforged and malformed access tokens staff | wrong audience | staff route\nforged and malformed access tokens staff | wrong audience | platform route'
run_mutant reuse-family-revocation 07-reuse-family-revocation.patch test/auth/refresh-stage3.e2e-spec.ts 'reuse after grace revokes refresh and access in the family' $'Stage 3 refresh behavior over HTTP customer reuse after grace revokes refresh and access in the family\nStage 3 refresh behavior over HTTP staff reuse after grace revokes refresh and access in the family'
run_mutant family-lock-skipped 08-family-lock-skipped.patch test/auth/refresh-family-race.e2e-spec.ts 'cannot insert a live session after family logout|logout-all revokes a family|reuse detection revokes the family|password change revokes another family' $'refresh family revocation race customer refresh cannot insert a live session after family logout\nrefresh family revocation race staff refresh cannot insert a live session after family logout\nrefresh family revocation race logout-all revokes a family whose replacement refresh is in flight\nrefresh family revocation race reuse detection revokes the family while the newest token is rotating\nrefresh family revocation race password change revokes another family whose replacement refresh is in flight'
run_mutant request-body-logged 09-request-body-logged.patch test/auth/auth-log-secrets-stage4.e2e-spec.ts 'captures logs, redacts request and response secrets' 'Stage 4 auth log secret redaction over HTTP captures logs, redacts request and response secrets, and records the actual path'
run_mutant authorization-redaction-disabled 10-authorization-redaction-disabled.patch test/auth/auth-log-secrets-stage4.e2e-spec.ts 'captures logs, redacts request and response secrets' 'Stage 4 auth log secret redaction over HTTP captures logs, redacts request and response secrets, and records the actual path'
run_mutant combined-customer-store-isolation 11-combined-customer-store-isolation.patch test/auth/customer-token-confusion.e2e-spec.ts 'rejects a store A token with store B key' 'customer token confusion e2e rejects a store A token with store B key' EXPECTED_SURVIVE 'the guard and session-filter layers are removed, but customer.findUnique remains store-scoped'
run_mutant all-three-customer-store-layers 12-cross-store-three-layer-bypass.patch test/auth/customer-token-confusion.e2e-spec.ts 'rejects a store A token with store B key' 'customer token confusion e2e rejects a store A token with store B key'

echo
echo '| Patch | Expected | Observed | Result |'
echo '| --- | --- | --- | --- |'
for index in "${!summary_patch[@]}"; do
  printf '| %s | %s | %s | %s |\n' "${summary_patch[$index]}" "${summary_expected[$index]}" "${summary_observed[$index]}" "${summary_result[$index]}"
done
if (( mismatch_count > 0 )); then
  echo "$mismatch_count mutation(s) mismatched; inspect the table above." >&2
  exit 1
fi
echo 'All mutations were detected and their targeted tests passed after restoration.'
