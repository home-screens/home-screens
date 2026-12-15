#!/usr/bin/env bash
# Exercise scripts/dev/require-green-run.sh against a stub gh. It is the gate
# release.sh, the Release workflow and the Nightly workflow stand behind, so
# it must pass only on a green run for the commit asked about, wait through a
# run that is still going, start E2E only when asked and only once, and give
# up rather than wait forever.
set -euo pipefail

SCRIPT="$(cd "$(dirname "$0")/.." && pwd)/dev/require-green-run.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT

mkdir -p "${WORK}/bin"
# Each `gh run list` answers the next line of runs.txt (an empty line is "no
# run yet", ERROR is a failed request); past the end the last line repeats.
# Every call is logged to calls.txt.
cat > "${WORK}/bin/gh" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "${STUB_DIR}/calls.txt"
[ "$1 $2" = "workflow run" ] && exit 0
n=$(( $(cat "${STUB_DIR}/n" 2>/dev/null || echo 0) + 1 ))
echo "${n}" > "${STUB_DIR}/n"
total=$(( $(wc -l < "${STUB_DIR}/runs.txt") ))
[ "${n}" -gt "${total}" ] && n=${total}
line="$(sed -n "${n}p" "${STUB_DIR}/runs.txt")"
if [ "${line}" = "ERROR" ]; then echo "error connecting to api.github.com" >&2; exit 1; fi
[ -n "${line}" ] && echo "${line}"
exit 0
EOF
chmod +x "${WORK}/bin/gh"
export PATH="${WORK}/bin:${PATH}" STUB_DIR="${WORK}" POLL_SECONDS=0
unset GITHUB_ACTIONS

SHA=0123456789abcdef0123456789abcdef01234567
STATUS=0
OUT=""

run() { # $1 = runs.txt contents (one look per line), then the script's arguments
  printf '%s\n' "$1" > "${WORK}/runs.txt"
  shift
  rm -f "${WORK}/n" "${WORK}/calls.txt"
  touch "${WORK}/calls.txt"
  STATUS=0
  OUT="$(bash "${SCRIPT}" "$@" 2>&1)" || STATUS=$?
}
expect_status() { # $1 = label, $2 = wanted exit status
  if [ "${STATUS}" != "$2" ]; then echo "FAIL: $1: exit ${STATUS}, want $2. Output:"; echo "${OUT}"; exit 1; fi
}
expect_out() { # $1 = label, $2 = text the output must hold
  if ! grep -qF -- "$2" <<< "${OUT}"; then echo "FAIL: $1: output lacks '$2'. Output:"; echo "${OUT}"; exit 1; fi
}
dispatches() { grep -c '^workflow run' "${WORK}/calls.txt" || true; }

echo "Test 1: a green run passes, and the question names the workflow, main and the commit"
run "completed|success|11|https://example.test/runs/11" ci.yml "${SHA}"
expect_status "green" 0
expect_out "green" "ci.yml passed for 01234567: https://example.test/runs/11"
if ! grep -qF -- "run list --workflow ci.yml --branch main --commit ${SHA}" "${WORK}/calls.txt"; then
  echo "FAIL: asked GitHub the wrong question:"; cat "${WORK}/calls.txt"; exit 1
fi
echo "ok"

echo "Test 2: a red run fails and says how to re-run it"
run "completed|failure|22|https://example.test/runs/22" ci.yml "${SHA}"
expect_status "red" 1
expect_out "red" "ended 'failure', not success"
expect_out "red" "gh run rerun 22 --failed"
echo "ok"

echo "Test 3: a cancelled run is not a pass"
run "completed|cancelled|23|https://example.test/runs/23" ci.yml "${SHA}"
expect_status "cancelled" 1
expect_out "cancelled" "ended 'cancelled'"
echo "ok"

echo "Test 4: it waits for a run to be queued and to finish, saying each change once"
run "
queued||33|u33
in_progress||33|u33
in_progress||33|u33
completed|success|33|u33" ci.yml "${SHA}"
expect_status "waited" 0
expect_out "waited" "is queued"
expect_out "waited" "is in_progress"
if [ "$(grep -c 'is in_progress' <<< "${OUT}")" != 1 ]; then echo "FAIL: repeated an unchanged status:"; echo "${OUT}"; exit 1; fi
if [ "$(dispatches)" != 0 ]; then echo "FAIL: started a run without --start-if-none"; exit 1; fi
echo "ok"

echo "Test 5: a failed request is retried, not taken as an answer"
run "ERROR
completed|success|44|u44" ci.yml "${SHA}"
expect_status "retried" 0
expect_out "retried" "trying again"
echo "ok"

echo "Test 6: --start-if-none starts the workflow on main once, then waits for it"
run "

in_progress||55|u55
completed|success|55|u55" --start-if-none e2e.yml "${SHA}"
expect_status "started" 0
if [ "$(dispatches)" != 1 ]; then echo "FAIL: started $(dispatches) runs, want 1:"; cat "${WORK}/calls.txt"; exit 1; fi
if ! grep -qx -- "workflow run e2e.yml --ref main" "${WORK}/calls.txt"; then echo "FAIL: started it wrongly:"; cat "${WORK}/calls.txt"; exit 1; fi
expect_out "started" "started one on main"
echo "ok"

echo "Test 7: --start-if-none leaves an existing red run alone"
run "completed|failure|66|u66" --start-if-none e2e.yml "${SHA}"
expect_status "existing red" 1
if [ "$(dispatches)" != 0 ]; then echo "FAIL: started a run over an existing one"; exit 1; fi
echo "ok"

echo "Test 8: with no run and no time left it gives up instead of waiting"
run "" ci.yml "${SHA}" 0
expect_status "gave up" 1
expect_out "gave up" "Gave up after 0 minutes: ci.yml for 01234567 is not started."
run "in_progress||77|u77" ci.yml "${SHA}" 0
expect_status "gave up running" 1
expect_out "gave up running" "is in_progress (u77)."
echo "ok"

echo "Test 9: in Actions a failure is an error annotation"
printf '%s\n' "completed|failure|88|u88" > "${WORK}/runs.txt"
rm -f "${WORK}/n"
OUT="$(GITHUB_ACTIONS=true bash "${SCRIPT}" ci.yml "${SHA}" 2>&1)" && { echo "FAIL: passed a red run"; exit 1; }
expect_out "annotation" "::error::ci.yml for 01234567 ended 'failure'"
echo "ok"

echo "Test 10: missing arguments are a usage error"
run "" ci.yml
expect_status "usage" 2
expect_out "usage" "Usage:"
echo "ok"

echo "All require-green-run tests passed"
